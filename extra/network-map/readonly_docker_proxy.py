"""Read-only Docker API gateway for the isolated test instance. No mutation endpoints."""
import http.client
import re
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ALLOWED = re.compile(r"^/(?:_ping|version|info|containers/json|containers/[a-f0-9]{12,64}/(?:json|stats)|networks(?:/[a-zA-Z0-9_.-]+)?|images/json|images/[a-zA-Z0-9_.:@/-]+/json|system/df)$")

class DockerConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(10)
        self.sock.connect("/var/run/docker.sock")

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        path = re.sub(r"^/v[0-9]+\.[0-9]+/", "/", self.path.split("?", 1)[0])
        if not ALLOWED.fullmatch(path):
            self.send_error(403)
            return
        conn = DockerConnection("localhost", timeout=10)
        try:
            conn.request("GET", self.path, headers={"Connection": "close"})
            response = conn.getresponse()
            body = response.read(32 * 1024 * 1024 + 1)
            if len(body) > 32 * 1024 * 1024:
                raise ValueError("Response limit exceeded")
            self.send_response(response.status)
            self.send_header("Content-Type", response.getheader("Content-Type", "application/json"))
            self.send_header("Content-Length", str(len(body)))
            for name in ("API-Version", "Docker-Experimental", "OSType"):
                value = response.getheader(name)
                if value:
                    self.send_header(name, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        except (OSError, ValueError, http.client.HTTPException):
            self.send_error(502)
        finally:
            conn.close()

    do_HEAD = do_GET

    def do_POST(self):
        self.send_error(403)

    do_DELETE = do_POST
    do_PUT = do_POST
    do_PATCH = do_POST

if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 2375), Handler).serve_forever()
