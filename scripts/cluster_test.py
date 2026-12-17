"""Exercise three real RivetKV processes on loopback in a fresh directory."""

import base64
import concurrent.futures
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import zlib


def ports(count):
    sockets = [socket.socket() for _ in range(count)]
    try:
        for sock in sockets:
            sock.bind(("127.0.0.1", 0))
        return [s.getsockname()[1] for s in sockets]
    finally:
        for s in sockets:
            s.close()


def wait_for(fn, seconds=15):
    end = time.monotonic() + seconds
    last = None
    while time.monotonic() < end:
        try:
            last = fn()
            if last:
                return last
        except OSError as exc:
            last = exc
        time.sleep(0.08)
    raise RuntimeError(("timed out", last))


def b64(key):
    return base64.urlsafe_b64encode(key).rstrip(b"=").decode()


class Cluster:
    def __init__(self, root, groups):
        self.root = Path(root)
        self.groups = groups
        self.nodes = {}
        self.http = ports(6)
        self.peers = [f"127.0.0.1:{p}" for p in self.http[3:]]
        self.name = "localtest"

    def start(self, i):
        assert i not in self.nodes
        with (self.root / f"{i}.log").open("ab") as log:
            self.nodes[i] = subprocess.Popen([
                "bin/rivetkv", "-data", str(self.root / str(i)),
                "-listen", f"127.0.0.1:{self.http[i-1]}", "-rpc", self.peers[i-1],
                "-cluster", self.name, "-node", str(i), "-peers", ",".join(self.peers),
                "-snapshot-every", "8", "-groups", str(self.groups),
                "-compact-after", "2", "-mem-bytes", "1024",
            ], stderr=log)

    def stop(self, i, crash=True):
        p = self.nodes.pop(i)
        if p.poll() is not None:
            raise RuntimeError(("unexpected exit", i, p.returncode))
        if crash:
            p.kill()
        else:
            p.terminate()
        if p.wait(timeout=15) != (-9 if crash else 0):
            raise RuntimeError(("shutdown", i, p.returncode))

    def request(self, i, method, key=None, value=None, uid=None, code=200, suffix=""):
        path = "/v1/kv/" + b64(key) if key is not None else "/v1/cluster"
        if method == "SCAN":
            path, method = "/v1/scan", "GET"
        c = http.client.HTTPConnection("127.0.0.1", self.http[i-1], timeout=6)
        try:
            c.request(method, path + suffix, value, {"Idempotency-Key": uid} if uid else {})
            res = c.getresponse()
            body = res.read()
            if res.status != code:
                raise RuntimeError((i, path, res.status, code, body[:100]))
            return body
        finally:
            c.close()

    def status(self, i):
        return json.loads(self.request(i, "GET"))["groups"]

    def stable(self):
        states = [self.status(i) for i in self.nodes]
        for group in zip(*states):
            leaders = {g["leader"] for g in group}
            if len(leaders) != 1 or not leaders.issubset(self.nodes):
                return False
            if sum(g["role"] == "leader" for g in group) != 1:
                return False
            if len({g["term"] for g in group}) != 1 or len({g["applied"] for g in group}) != 1:
                return False
        return states[0]

    def exercise(self):
        for i in (1, 2, 3):
            self.start(i)
        wait_for(self.stable)
        key = b"\x00\xffdemo"
        group = zlib.crc32(key) % self.groups
        self.request(1,"PUT",key,b"first","once",204)
        self.request(2,"PUT",key,b"current","second",204)
        self.request(3,"PUT",key,b"bad","once",409)
        self.request(1,"PUT",b"gone",b"value",code=204)
        self.request(2,"DELETE",b"gone",code=204)
        self.request(2,"PUT",b"ttl",b"value","expiry",204,"?ttl=1s")
        old = wait_for(self.stable)[group]["leader"]
        self.stop(old)
        new = wait_for(self.stable)[group]["leader"]
        print(f"group {group}: killed leader {old}, elected {new}", flush=True)
        assert self.request(new,"GET",key) == b"current"
        self.request(new,"PUT",key,b"first","once",204)
        assert self.request(new,"GET",key) == b"current"
        live = list(self.nodes)
        def write(j):
            k = f"k{j:03}".encode()
            self.request(live[j%2],"PUT",k,k,f"write-{j}",204)
        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            list(pool.map(write,range(60)))
        assert all(g["snapshot"] > 0 for g in wait_for(self.stable))
        self.start(old)
        wait_for(self.stable)
        assert json.loads(self.request(old,"SCAN",suffix="?start=aw&end=bA&limit=100")) == [
            {"key": b64(f"k{j:03}".encode()), "value": b64(f"k{j:03}".encode())} for j in range(60)]
        print("verified snapshot catch-up and 60 concurrent writes",flush=True)
        leader = wait_for(self.stable)[group]["leader"]
        others = [i for i in self.nodes if i != leader]
        for i in others:
            self.stop(i)
        self.request(leader,"PUT",key,b"uncertain","uncertain",503)
        self.request(leader,"GET",key,code=503)
        self.stop(leader)
        for i in others:
            self.start(i)
        wait_for(self.stable)
        assert self.request(others[0],"GET",key) == b"current"
        self.start(leader)
        wait_for(self.stable)
        assert self.request(leader,"GET",key) == b"current"
        self.request(leader,"GET",b"gone",code=404)
        self.request(leader,"PUT",b"ttl",b"value","expiry",204,"?ttl=1s")
        self.request(leader,"GET",b"ttl",code=404)
        for i in list(self.nodes):
            self.stop(i)
        for i in (1,2,3):
            self.start(i)
        wait_for(self.stable)
        self.request(1,"PUT",key,b"first","once",204)
        assert self.request(3,"GET",key) == b"current"
        assert len(json.loads(self.request(2,"SCAN")))==61
        wait_for(self.stable)
        print("verified quorum loss, divergent suffix repair, TTL, deduplication and full restart",flush=True)

    def close(self):
        for i in list(self.nodes):
            self.stop(i,False)

    def migrate(self):
        # A running voter must prevent migration. Then require a clean,
        # converged shutdown and rebuild the database under a fresh name.
        wait_for(self.stable)
        dest = self.root / "resharded"
        command = ["bin/reshard", "-cluster", self.name, "-groups", str(self.groups),
                   "-peers", ",".join(self.peers), "-new-cluster", "expanded",
                   "-sources", ",".join(str(self.root / str(i)) for i in (1,2,3)),
                   "-out", str(dest), "-new-groups", "4"]
        assert subprocess.run(command, capture_output=True).returncode != 0
        self.close()
        subprocess.run(command, check=True)
        assert (dest / "COMPLETE").exists()
        assert subprocess.run(command, capture_output=True).returncode != 0
        self.root, self.groups, self.name = dest, 4, "expanded"
        for i in (1,2,3):
            self.start(i)
        wait_for(self.stable)
        key = b"\x00\xffdemo"
        self.request(1,"PUT",key,b"first","once",204)
        assert self.request(2,"GET",key) == b"current"
        rows = json.loads(self.request(3,"SCAN"))
        assert len(rows) == 61
        for j in range(60):
            k = b64(f"k{j:03}".encode())
            assert rows[j+1] == {"key": k, "value": k}
        self.request(1,"PUT",b"new",b"new",code=204)
        assert self.request(2,"GET",b"new") == b"new"
        print("verified four-group migration, deduplication and new writes")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        cluster = Cluster(tmp,int(os.getenv("RIVETKV_GROUPS","2")))
        try:
            cluster.exercise()
            cluster.migrate()
        except BaseException:
            for path in Path(tmp).glob("*.log"):
                print(path, path.read_text()[-650:])
            raise
        finally:
            cluster.close()
