"""Kill real leaders under load and check completed client histories and recovery."""
import argparse
import base64
import concurrent.futures
import http.client
import json
from pathlib import Path
import random
import statistics
import subprocess
import tempfile
import threading
import time

from cluster_test import Cluster, b64, wait_for
from history import Operation, linearizable


def request(cluster, node, key, method, value, uid):
    """Retry only ambiguous responses. Reuse the operation ID across voters."""
    start = time.monotonic_ns()
    attempts = 0
    while time.monotonic_ns() - start < 20_000_000_000:
        i = (node - 1 + attempts) % 3
        attempts += 1
        conn = http.client.HTTPConnection("127.0.0.1", cluster.http[i], timeout=5)
        try:
            conn.request(method, "/v1/kv/" + b64(key), value, {"Idempotency-Key": uid})
            response = conn.getresponse()
            body = response.read()
            end = time.monotonic_ns()
            if method == "GET" and response.status in (200, 404):
                return Operation(start, end, method, body if response.status == 200 else None), attempts
            if method != "GET" and response.status == 204:
                return Operation(start, end, method, value), attempts
            if response.status != 503:
                raise RuntimeError((uid, response.status, body[:120]))
        except (OSError, http.client.HTTPException):
            pass
        finally:
            conn.close()
        time.sleep(.035)
    raise TimeoutError(uid)


def verify_keys(cluster, expected):
    # An HTTP scan may route to the leader. Independently compare every
    # local durable state through the locked offline reshard check below.
    rows = []
    cursor = ""
    while True:
        page = json.loads(cluster.request(1, "SCAN", suffix="?limit=97&start=" + cursor))
        if not page:
            break
        rows.extend(page)
        if len(rows) > len(expected):
            raise AssertionError("duplicate or unexpected keys")
        last = page[-1]["key"]
        cursor = b64(base64.urlsafe_b64decode(last + "===") + b"\0")
    wanted = [{"key": b64(k), "value": b64(v)} for k, v in sorted(expected.items())]
    if rows != wanted:
        raise AssertionError(("scan differs from confirmed state", len(rows), len(wanted)))


def history_record(op):
    return [op.start, op.end, op.method, None if op.value is None else b64(op.value)]


def check_report(path):
    """Recheck the collected bounded histories without starting any servers."""
    with path.open() as report:
        records = [json.loads(line) for line in report]
    if len(records) < 2:
        raise ValueError("empty or unfinished report")
    *cycles, summary = records
    latencies = []
    for i, record in enumerate(cycles):
        if record["cycle"] != i or record["leader"] == record["old"]:
            raise ValueError(("invalid election", i))
        ops = [Operation(a, b, method, None if value is None else
                         base64.urlsafe_b64decode(value + "==="))
               for a, b, method, value in record["operations"]]
        if len(ops) != 10 or ops[-1].method != "GET" or not linearizable(ops):
            raise ValueError(("invalid register history", i))
        if record["uniqueWrites"] != (i + 1) * 3 * summary["batch"]:
            raise ValueError(("inconsistent write count", i))
        latencies.append(record["observedMs"])
    if (len(cycles) != summary["histories"] or not summary["fullRestart"]
            or not summary["offlineAgreement"] or max(latencies) != summary["maxMs"]
            or statistics.median(latencies) != summary["medianMs"]
            or cycles[-1]["uniqueWrites"] != summary["uniqueWrites"]
            or cycles[-1]["retries"] != summary["retries"]):
        raise ValueError("inconsistent or incomplete run summary")
    print(summary)


def run(cluster, args, output):
    rng = random.Random(args.seed)
    expected = {}
    for voter in (1, 2, 3):
        cluster.start(voter)
    elect_ms = []
    retries = 0
    histories = 0
    writes = 0
    for cycle in range(args.cycles):
        old = wait_for(cluster.stable)[0]["leader"]
        start = threading.Barrier(7)
        key = f"shared/{cycle}".encode()
        delay = rng.uniform(0, .04)
        plans = [["PUT", rng.choice(["GET", "DELETE", "PUT"]), "GET"] for _ in range(3)]

        def contender(worker):
            start.wait(10)
            result = []
            for pos, method in enumerate(plans[worker]):
                uid = f"race-{cycle}-{worker}-{pos}"
                value = uid.encode() if method == "PUT" else None
                result.append(request(cluster, worker+1, key, method, value, uid))
            return result

        def writer(worker):
            start.wait(10)
            confirmed = {}
            extra = 0
            for pos in range(args.batch):
                uid = f"unique-{cycle}-{worker}-{pos}"
                k = uid.encode()
                value = k + b"\0\xff" + bytes(64)
                _, attempts = request(cluster, worker+1, k, "PUT", value, uid)
                confirmed[k] = value
                extra += attempts - 1
            return confirmed, extra

        def elected():
            for i in cluster.nodes:
                status = cluster.status(i)[0]
                if status["role"] == "leader" and status["leader"] == i:
                    return i
            return None

        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            readers = [pool.submit(contender, i) for i in range(3)]
            writers = [pool.submit(writer, i) for i in range(3)]
            start.wait(10)
            time.sleep(delay)
            killed = time.monotonic_ns()
            cluster.stop(old)
            leader = wait_for(elected)
            observed = time.monotonic_ns()
            elapsed = round((observed - killed) / 1e6, 2)
            elect_ms.append(elapsed)
            if cycle % 2:
                cluster.start(old)
            ops = [item for job in readers for item in job.result()]
            for job in writers:
                confirmed, extra = job.result()
                expected.update(confirmed)
                writes += len(confirmed)
                retries += extra
            if old not in cluster.nodes:
                cluster.start(old)
        wait_for(cluster.stable, 30)
        ops.append(request(cluster, old, key, "GET", None, f"after-{cycle}"))
        retries += sum(n-1 for _, n in ops)
        history = [op for op, _ in ops]
        record = dict(cycle=cycle, old=old, leader=leader, observedMs=elapsed,
                      killedNs=killed, operations=[history_record(op) for op in history],
                      uniqueWrites=writes, retries=retries)
        print(json.dumps(record), file=output, flush=True)
        if not linearizable(history):
            raise AssertionError(("nonlinearizable register", record))
        histories += 1
        if history[-1].value is not None:
            expected[key] = history[-1].value
        verify_keys(cluster, expected)
        print(f"cycle {cycle+1}: {old} -> {leader}, {elapsed} ms, {writes} unique writes", flush=True)

    wait_for(cluster.stable)
    for i in list(cluster.nodes):
        cluster.stop(i)
    for i in (1, 2, 3):
        cluster.start(i)
    wait_for(cluster.stable, 30)
    verify_keys(cluster, expected)
    wait_for(cluster.stable)
    cluster.close()
    subprocess.run(["bin/reshard", "-cluster", cluster.name, "-groups", "1",
                    "-peers", ",".join(cluster.peers), "-new-cluster", "checked",
                    "-sources", ",".join(str(cluster.root / str(i)) for i in (1, 2, 3)),
                    "-out", str(cluster.root / "verified"), "-new-groups", "2"], check=True)
    print(json.dumps(dict(seed=args.seed, batch=args.batch, histories=histories, uniqueWrites=writes,
                          retries=retries, medianMs=statistics.median(elect_ms),
                          maxMs=max(elect_ms), fullRestart=True, offlineAgreement=True)),
          file=output, flush=True)
    print("All histories, read-backs, full restart and offline replicas verified.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--cycles", type=int, default=12)
    parser.add_argument("--batch", type=int, default=32)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--out", type=Path, default=Path("bin/failover.jsonl"))
    parser.add_argument("--verify", type=Path)
    options = parser.parse_args()
    if options.verify:
        check_report(options.verify)
        raise SystemExit(0)
    if min(options.cycles, options.batch) < 1:
        parser.error("positive cycles and batch required")
    with tempfile.TemporaryDirectory() as root, options.out.open("x") as output:
        cluster = Cluster(root, 1)
        try:
            run(cluster, options, output)
        except BaseException:
            for path in Path(root).glob("*.log"):
                print(path.read_text()[-500:])
            raise
        finally:
            cluster.close()
