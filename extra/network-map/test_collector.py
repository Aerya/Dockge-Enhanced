import json
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch
from http.server import ThreadingHTTPServer
from collector import Sampler, endpoint, parse_table, handler

CID = "a" * 64
SECOND = "b" * 64
TABLE = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n 0: 020011AC:C350 08080808:01BB 01 00000000:00000000 00:00000000 00000000 0 0 123\n"

class CollectorTests(unittest.TestCase):
    def test_decoding_and_listener_exclusion(self):
        self.assertEqual(endpoint("0100007F:1F90"), ("127.0.0.1", 8080))
        self.assertEqual(endpoint("00000000000000000000000001000000:01BB", True), ("::1", 443))
        rows, _ = parse_table(TABLE, "tcp")
        self.assertEqual(rows[0]["remoteAddress"], "8.8.8.8")
        self.assertEqual(rows[0]["scope"], "public")
        self.assertEqual(parse_table(TABLE.replace("08080808:01BB", "00000000:0000"), "udp")[0], [])
        self.assertEqual(parse_table(TABLE.replace(" 01 ", " 0A "), "tcp")[0], [])
        self.assertEqual(parse_table("header\nmalformed\n", "tcp")[0], [])

    def fixture(self, root, pid, cid, ns):
        p = root / str(pid)
        (p / "ns").mkdir(parents=True)
        (p / "ns/net").symlink_to(ns)
        (p / "net").mkdir()
        for proto in ("tcp", "tcp6", "udp", "udp6"):
            (p / "net" / proto).write_text(TABLE if proto == "tcp" else "header\n")
        (p / "cgroup").write_text("0::/docker/" + cid)

    def test_shared_gluetun_deduplicated_opt_in_and_pid_identity(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            self.fixture(root, 1, "host", "net:[1]")
            self.fixture(root, 12, CID, "net:[2]")
            self.fixture(root, 13, SECOND, "net:[2]")
            containers = [dict(id=CID, pid=12, stack="vpn", name="gluetun", gluetun=True), dict(id=SECOND, pid=13, stack="app", name="client")]
            now = [1000]
            sampler = Sampler(root, lambda: now[0])
            excluded = sampler.snapshot(containers, False)
            self.assertEqual(excluded["groups"][0]["status"], "excluded")
            self.assertEqual(sampler.history, {})
            result = sampler.snapshot(containers, True)
            self.assertEqual(len(result["groups"]), 1)
            self.assertEqual(len(result["groups"][0]["connections"]), 1)
            self.assertEqual(len(result["groups"][0]["containers"]), 2)
            now[0] += 15
            again = sampler.snapshot(containers, True)
            self.assertEqual(again["groups"][0]["connections"][0]["firstSeen"], 1000)
            (root / "12/cgroup").write_text("0::/docker/not-the-same-container")
            self.assertEqual(sampler.snapshot(containers[:1], True)["unavailable"], [CID])
            self.assertEqual(sampler.snapshot([dict(id=CID, pid=12, mode="host")], True)["groups"], [])
            now[0] += 901
            sampler.snapshot([], False)
            self.assertFalse(sampler.history)

    def test_unavailable_is_not_empty_success(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            self.fixture(root, 1, "host", "net:[1]")
            self.fixture(root, 12, CID, "net:[2]")
            for f in (root / "12/net").iterdir():
                f.unlink()
            group = Sampler(root).snapshot([dict(id=CID, pid=12)], False)["groups"][0]
            self.assertEqual(group["status"], "unavailable")
            self.assertTrue(group["partial"])

    def test_global_connection_budget(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            self.fixture(root, 12, CID, "net:[2]")
            self.fixture(root, 13, SECOND, "net:[3]")
            with patch("collector.MAX_ROWS", 1):
                result = Sampler(root).snapshot([dict(id=CID, pid=12), dict(id=SECOND, pid=13)], True)
            self.assertEqual(sum(len(g["connections"]) for g in result["groups"]), 1)
            self.assertTrue(result["groups"][1]["partial"])

    def test_http_token_and_body_limits(self):
        token = "x" * 40
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler(Sampler(), token))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/snapshot"
        try:
            req = urllib.request.Request(url, data=b'{}', method="POST")
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(req)
            self.assertEqual(error.exception.code, 401)
            error.exception.close()
            req = urllib.request.Request(url, data=json.dumps({"containers": []}).encode(), headers={"Authorization": "Bearer " + token})
            with urllib.request.urlopen(req) as r:
                self.assertEqual(json.load(r)["groups"], [])
            req = urllib.request.Request(url, data=b'x' * (256 * 1024 + 1), headers={"Authorization": "Bearer " + token})
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(req)
            self.assertEqual(error.exception.code, 400)
            error.exception.close()
        finally:
            server.shutdown()
            server.server_close()

if __name__ == "__main__":
    unittest.main()
