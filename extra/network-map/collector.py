"""Passive, demand-driven Docker network namespace sampler. No Docker API access."""
import collections
import hmac
import ipaddress
import json
import os
from pathlib import Path
import socket
from socketserver import ThreadingUnixStreamServer
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PROC = Path(os.environ.get("HOST_PROC", "/host/proc"))
MAX_ROWS = 5000
MAX_BYTES = 2 * 1024 * 1024
HISTORY_SECONDS = 900
TCP_STATES = {"01": "ESTABLISHED", "02": "SYN_SENT", "03": "SYN_RECV", "04": "FIN_WAIT1", "05": "FIN_WAIT2", "06": "TIME_WAIT", "07": "CLOSE", "08": "CLOSE_WAIT", "09": "LAST_ACK", "0B": "CLOSING"}


def endpoint(value, ipv6=False):
    address, port = value.split(":")
    raw = bytes.fromhex(address)
    if ipv6:
        raw = b"".join(raw[i:i + 4][::-1] for i in range(0, 16, 4)) if struct.pack("=I", 1)[0] else raw
    elif struct.pack("=I", 1)[0]:
        raw = raw[::-1]
    return socket.inet_ntop(socket.AF_INET6 if ipv6 else socket.AF_INET, raw), int(port, 16)


def scope(address):
    ip = ipaddress.ip_address(address)
    ip = getattr(ip, "ipv4_mapped", None) or ip
    if ip.is_loopback:
        return "local"
    return "public" if ip.is_global else "lan"


def parse_table(text, protocol):
    rows = []
    truncated = False
    for line in text.splitlines()[1:]:
        parts = line.split()
        if len(parts) < 10:
            continue
        try:
            local, lp = endpoint(parts[1], protocol.endswith("6"))
            remote, rp = endpoint(parts[2], protocol.endswith("6"))
            if not rp or ipaddress.ip_address(remote).is_unspecified or parts[3] == "0A":
                continue
            rows.append({"protocol": protocol.rstrip("6"), "family": 6 if protocol.endswith("6") else 4,
                         "localAddress": local, "localPort": lp, "remoteAddress": remote, "remotePort": rp,
                         "state": TCP_STATES.get(parts[3], parts[3]) if protocol.startswith("tcp") else "CONNECTED",
                         "scope": scope(remote)})
            if len(rows) >= MAX_ROWS:
                truncated = True
                break
        except (ValueError, OSError):
            continue
    return rows, truncated


class Sampler:
    def __init__(self, proc=PROC, clock=time.time, geo=None):
        self.proc, self.clock, self.geo = proc, clock, geo
        self.history = collections.OrderedDict()
        self.cache = {}
        self.geo_cache = {}
        self.lock = threading.Lock()

    def locate(self, address):
        if not self.geo:
            return None
        if address not in self.geo_cache:
            try:
                record = self.geo.get(address) or {}
                loc = record.get("location", {})
                self.geo_cache[address] = {"country": record.get("country", {}).get("iso_code", ""),
                                           "city": record.get("city", {}).get("names", {}).get("en", ""),
                                           "latitude": loc.get("latitude"), "longitude": loc.get("longitude")}
            except (ValueError, OSError):
                self.geo_cache[address] = None
            if len(self.geo_cache) > 10000:
                self.geo_cache.pop(next(iter(self.geo_cache)))
        return self.geo_cache[address]

    def snapshot(self, containers, include_gluetun):
        with self.lock:
            return self._snapshot(containers, include_gluetun)

    def _snapshot(self, containers, include_gluetun):
        now = self.clock()
        groups = {}
        unavailable = []
        for c in containers:
            cid, pid = c.get("id", ""), c.get("pid", 0)
            if not isinstance(cid, str) or len(cid) != 64 or any(x not in "0123456789abcdef" for x in cid) or type(pid) is not int or pid <= 1:
                raise ValueError("Invalid container identity")
            if c.get("mode") in ("host", "none"):
                continue
            try:
                # Bind the supplied host PID to its container; never fall back to the host namespace.
                if cid not in (self.proc / str(pid) / "cgroup").read_text():
                    raise ValueError("Container PID identity mismatch")
                ns = os.readlink(self.proc / str(pid) / "ns/net")
                group = groups.setdefault(ns, {"key": ns, "pid": pid, "containers": [], "gluetun": False})
                group["containers"].append({k: str(c.get(k, ""))[:160] for k in ("id", "name", "stack", "service")})
                group["gluetun"] |= c.get("gluetun") is True
            except (OSError, ValueError):
                unavailable.append(cid)
        result = []
        active = set()
        remaining = MAX_ROWS
        for ns, group in groups.items():
            active.add(ns)
            if group["gluetun"] and not include_gluetun:
                group.pop("pid")
                result.append({**group, "status": "excluded", "connections": [], "partial": False})
                continue
            if remaining <= 0:
                group.pop("pid")
                result.append({**group, "status": "available", "partial": True, "connections": []})
                continue
            cached = self.cache.get(ns)
            if cached and now - cached[0] < 10:
                rows, partial, errors = cached[1:]
            else:
                rows, partial, errors = [], False, 0
                for proto in ("tcp", "tcp6", "udp", "udp6"):
                    try:
                        # Recheck namespace before and after each read to handle recreation/PID reuse.
                        if os.readlink(self.proc / str(group["pid"]) / "ns/net") != ns:
                            raise ValueError("Namespace changed")
                        with (self.proc / str(group["pid"]) / "net" / proto).open() as f:
                            data = f.read(MAX_BYTES + 1)
                        parsed, cut = parse_table(data[:MAX_BYTES], proto)
                        if os.readlink(self.proc / str(group["pid"]) / "ns/net") != ns:
                            raise ValueError("Namespace changed")
                        rows.extend(parsed)
                        partial |= cut or len(data) > MAX_BYTES
                        if len(rows) >= remaining:
                            partial = True
                            rows = rows[:remaining]
                            break
                    except (OSError, ValueError):
                        errors += 1
                self.cache[ns] = (now, rows, partial, errors)
            group.pop("pid")
            partial |= len(rows) > remaining
            rows = rows[:remaining]
            remaining -= len(rows)
            connections = []
            for row in rows[:MAX_ROWS]:
                key = (ns, row["protocol"], row["localAddress"], row["localPort"], row["remoteAddress"], row["remotePort"])
                first, _ = self.history.get(key, (now, now))
                self.history[key] = (first, now)
                self.history.move_to_end(key)
                connections.append({**row, "firstSeen": first, "lastSeen": now,
                                    "geo": self.locate(row["remoteAddress"]) if row["scope"] == "public" else None})
            result.append({**group, "status": "unavailable" if errors == 4 else "available",
                           "partial": partial or bool(errors) or len(rows) > MAX_ROWS, "connections": connections})
        self.cache = {k: v for k, v in self.cache.items() if k in active}
        while self.history and (len(self.history) > 20000 or next(iter(self.history.values()))[1] < now - HISTORY_SECONDS):
            self.history.popitem(last=False)
        return {"capturedAt": now, "groups": result, "unavailable": unavailable, "geoAvailable": self.geo is not None,
                "samplingSeconds": 15, "historySeconds": HISTORY_SECONDS, "mode": "socket-snapshot"}


def handler(sampler, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # No IPs, authorization headers or network data in request logs.

        def do_POST(self):
            if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + token):
                self.send_error(401)
                return
            if self.path != "/snapshot":
                self.send_error(404)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 256 * 1024:
                    raise ValueError("Invalid body size")
                data = json.loads(self.rfile.read(length))
                containers = data["containers"]
                if not isinstance(containers, list) or len(containers) > 256:
                    raise ValueError("Invalid container count")
                response = sampler.snapshot(containers, data.get("includeGluetun") is True)
                raw = json.dumps(response, separators=(",", ":")).encode()
            except (ValueError, TypeError, KeyError, AttributeError):
                self.send_error(400)
                return
            except Exception:
                self.send_error(503)
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
    return Handler


if __name__ == "__main__":
    token = Path(os.environ.get("TOKEN_FILE", "/run/secrets/network_map_token")).read_text().strip()
    if len(token) < 32:
        raise SystemExit("Collector token must contain at least 32 characters")
    geo = None
    db = Path("/data/geoip.mmdb")
    if db.exists():
        import maxminddb
        geo = maxminddb.open_database(str(db))
    unix_socket = os.environ.get("UNIX_SOCKET")
    if unix_socket:
        Path(unix_socket).unlink(missing_ok=True)
        server = ThreadingUnixStreamServer(unix_socket, handler(Sampler(geo=geo), token))
        os.chmod(unix_socket, 0o600)
    else:
        server = ThreadingHTTPServer(("0.0.0.0", 8090), handler(Sampler(geo=geo), token))
    server.timeout = 15
    print("Network map collector listening; passive socket sampling only", flush=True)
    server.serve_forever()
