"""Exercise a private local server and verify every acknowledged write after SIGKILL."""

import base64
import concurrent.futures
import http.client
import json
import socket
import subprocess
import tempfile
import time


def encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def request(conn, method, path, value=None, status=200):
    conn.request(method, path, value)
    response = conn.getresponse()
    body = response.read()
    if response.status != status:
        raise RuntimeError((method, path, response.status, body[:100]))
    return body


def write_batch(port, cycle, worker):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    records = {}
    try:
        for i in range(20):
            key = bytes([worker, i, 0, 255])
            path = "/v1/kv/" + encode(key)
            value = bytes([cycle, worker, i, 255]) * 64
            request(conn, "PUT", path, value, 204)
            if (i + cycle) % 5 == 0:
                request(conn, "DELETE", path, status=204)
                request(conn, "GET", path, status=404)
            else:
                if request(conn, "GET", path) != value:
                    raise RuntimeError(("stale read", key))
                records[key] = value
        return records
    finally:
        conn.close()


def verify(conn, expected):
    rows = json.loads(request(conn, "GET", "/v1/scan?limit=1000"))
    want = [{"key": encode(k), "value": encode(v)} for k, v in sorted(expected.items())]
    if rows != want:
        raise RuntimeError(("recovery mismatch", len(rows), len(want)))


def run(directory, cycles=12, clients=8):
    expected = {}
    for cycle in range(cycles + 1):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        args = ["bin/rangecairn", "-listen", f"127.0.0.1:{port}", "-data", directory,
                "-mem-bytes", "4096", "-cache-bytes", "16384", "-compact-after", "3"]
        with tempfile.TemporaryFile() as log, subprocess.Popen(args, stderr=log) as proc:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
            try:
                for _ in range(500):
                    if proc.poll() is not None:
                        raise RuntimeError("server exited before ready")
                    try:
                        conn.connect()
                        break
                    except ConnectionRefusedError:
                        time.sleep(0.01)
                else:
                    raise TimeoutError("server startup")
                request(conn, "GET", "/health")
                verify(conn, expected)
                if cycle == cycles:
                    print(f"Verified {cycles} crash recoveries with {clients} HTTP clients")
                    proc.terminate()
                    if proc.wait(timeout=20):
                        raise RuntimeError("shutdown failed")
                    return
                with concurrent.futures.ThreadPoolExecutor(clients) as pool:
                    futures = [pool.submit(write_batch, port, cycle, i) for i in range(clients)]
                    expected = {}
                    for future in futures:
                        expected.update(future.result())
                # All client writes have returned. A background flush may still be active.
                proc.kill()
                proc.wait(timeout=10)
            except BaseException:
                proc.kill()
                proc.wait()
                log.seek(0)
                print(log.read()[-1200:].decode(errors="replace"))
                raise
            finally:
                conn.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        run(directory)
