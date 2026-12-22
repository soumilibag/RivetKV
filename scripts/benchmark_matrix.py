"""Repeated local HTTP experiments. Each replicate gets a fresh process set."""
import argparse
import csv
import hashlib
import itertools
import json
import random
import statistics
from pathlib import Path
from types import SimpleNamespace

from benchmark import isolated

FIELDS = "trial mode keys order clients read_fraction seed seconds operations errors ops_s p50_ns p95_ns p99_ns".split()


def run(options):
    options.out.mkdir(parents=True, exist_ok=True)
    binary = hashlib.sha256(Path("bin/rivetkv").read_bytes()).hexdigest()
    with (options.out / "samples.csv").open("x", newline="") as output:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(FIELDS)
        for trial in range(1, options.repeat + 1):
            for replicated, keys in itertools.product((False, True), options.keys):
                args = SimpleNamespace(
                    replicated=replicated, keys=keys, groups=1, clients=1, value_bytes=128,
                    mem_bytes=4194304, cache_bytes=16777216, compact_after=4,
                    read_fraction=.9, distribution="uniform", no_bloom=False,
                    unsafe_async=False, seed=42 + trial, seconds=options.seconds, warmup=1,
                )

                def matrix(measure, environment, config):
                    mode = config["mode"]
                    config.pop("clientConcurrency")
                    config.pop("readFraction")
                    if hashlib.sha256(Path("bin/rivetkv").read_bytes()).hexdigest() != binary:
                        raise RuntimeError("server binary changed during the experiment")
                    environment["binarySHA256"] = binary
                    config["extra"].pop("seed")
                    meta = dict(environment=environment, config=config)
                    filename = options.out / f"{trial}-{mode}-{keys}.json"
                    filename.write_text(json.dumps(meta, indent=2) + "\n")
                    cases = list(itertools.product(options.clients, (.9, .1)))
                    random.Random(args.seed).shuffle(cases)
                    for position, (clients, fraction) in enumerate(cases):
                        args.clients, args.read_fraction = clients, fraction
                        args.seed = 1000 * trial + position
                        warmup = measure("mixed", args.warmup)
                        if warmup["errors"]:
                            raise RuntimeError(("warmup", warmup))
                        args.seed += 100
                        result = measure("mixed", args.seconds)
                        lat = result["latency"]
                        writer.writerow([trial, mode, keys, position, clients, fraction,
                                         args.seed, round(result["durationSeconds"], 6),
                                         result["operations"], result["errors"],
                                         round(result["throughputOpsPerSecond"], 3),
                                         lat["p50Ns"], lat["p95Ns"], lat["p99Ns"]])
                        output.flush()
                    print("completed", trial, mode, keys, flush=True)

                isolated(args, matrix)


def summarize(directory):
    with (directory / "samples.csv").open() as source:
        rows = list(csv.DictReader(source))
    groups = {}
    for row in rows:
        case = (int(row["keys"]), int(row["clients"]), row["read_fraction"], row["mode"])
        groups.setdefault(case, []).append(row)
    lines = ["| Keys | Clients | Reads | Mode | Runs | Ops/s | p50 ms | p95 ms | p99 ms | Errors |",
             "|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|"]
    for (keys, clients, fraction, mode), values in sorted(groups.items()):
        def median(key):
            return statistics.median(float(v[key]) for v in values)
        latencies = " | ".join(f"{median(p)/1e6:.2f}" for p in ("p50_ns", "p95_ns", "p99_ns"))
        errors = sum(int(v["errors"]) for v in values)
        lines.append(f"| {keys} | {clients} | {float(fraction):.0%} | {mode} | {len(values)} | "
                     f"{median('ops_s'):.1f} | {latencies} | {errors} |")
    (directory / "results.md").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("bin/matrix"))
    parser.add_argument("--repeat", type=int, default=3)
    parser.add_argument("--seconds", type=int, default=3)
    parser.add_argument("--keys", type=int, nargs="+", default=[128, 1024])
    parser.add_argument("--clients", type=int, nargs="+", default=[1, 4, 8, 16, 32])
    parser.add_argument("--summarize", action="store_true")
    opts = parser.parse_args()
    if min(opts.repeat, opts.seconds, *opts.keys, *opts.clients) < 1 or max(opts.clients) > 128:
        parser.error("positive values required and at most 128 clients")
    if not opts.summarize:
        run(opts)
    summarize(opts.out)
