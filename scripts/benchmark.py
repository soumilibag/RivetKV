"""Run a local HTTP benchmark against disposable native Linux voters."""
import argparse
import concurrent.futures
import datetime
import http.client
import json
import math
import os
import platform
from pathlib import Path
import random
import secrets
import subprocess
import tempfile
import threading
import time
from cluster_test import ports, b64, wait_for


def git(*args):
    return subprocess.check_output(["git","-c",f"safe.directory={Path.cwd()}",*args],text=True).strip()


def summary(samples):
    samples.sort()
    if not samples:
        raise RuntimeError("no successful latency samples")
    def p(fraction):
        return samples[math.ceil(len(samples)*fraction)-1]
    return dict(p50Ns=p(.50),p95Ns=p(.95),p99Ns=p(.99),p999Ns=p(.999),
                maxNs=samples[-1],meanNs=sum(samples)//len(samples))


def run(args,root,processes, matrix=None):
    voters=3 if args.replicated else 1
    endpoints=ports(voters*2)
    peers=[f"127.0.0.1:{p}" for p in endpoints[voters:]]
    build=subprocess.check_output(["go","version","bin/rivetkv"],text=True).strip()
    env=dict(os="linux",arch=platform.machine(),logicalCores=os.cpu_count(),
             memoryBytes=int(Path("/proc/meminfo").read_text().split()[1])*1024,
             goVersion=build.split()[-1],containerized=False,
             gitCommit=git("rev-parse","HEAD"),gitDirty=bool(git("status","--porcelain")))
    for line in Path("/proc/cpuinfo").read_text().splitlines():
        if line.startswith("model name"):
            env["cpuModel"]=line.split(":",1)[1].strip()
            break
    cfg=dict(mode="replicated" if args.replicated else "single-node",nodes=voters,
             groups=args.groups,durationSeconds=args.seconds,warmupSeconds=args.warmup,
             clientConcurrency=args.clients,keyBytes=16,valueBytes=args.value_bytes,
             readFraction=args.read_fraction,keyspaceSize=args.keys,distribution=args.distribution,
             syncWrites=not args.unsafe_async,memtableBytes=args.mem_bytes,cacheBytes=args.cache_bytes,
             bloomEnabled=not args.no_bloom,compactAfter=args.compact_after,
             extra=dict(seed=args.seed,snapshotEvery=64,scanLimit=16,protocol="HTTP/1.1",
                        storageRoot=str(Path(root).parent)))
    for i in range(voters):
        cmd=["bin/rivetkv","-listen",f"127.0.0.1:{endpoints[i]}","-data",f"{root}/{i}",
             "-mem-bytes",str(args.mem_bytes),"-cache-bytes",str(args.cache_bytes),
             "-compact-after",str(args.compact_after)]
        if args.no_bloom:
            cmd.append("-no-bloom")
        if args.unsafe_async:
            cmd.append("-async")
        if args.replicated:
            cmd+=["-cluster","bench","-node",str(i+1),"-peers",",".join(peers),
                  "-rpc",peers[i],"-groups",str(args.groups)]
        processes.append(subprocess.Popen(cmd,stderr=subprocess.DEVNULL))

    def client(i):
        return http.client.HTTPConnection("127.0.0.1",endpoints[i%voters],timeout=5)

    def request(c,method,path,body=None):
        c.request(method,path,body)
        res=c.getresponse()
        data=res.read()
        if res.status not in (200,204):
            raise OSError(res.status)
        return data

    def ready():
        for i in range(voters):
            c=client(i)
            try:
                request(c,"GET","/health")
                if args.replicated and not all(g["leader"] for g in json.loads(request(c,"GET","/v1/cluster"))["groups"]):
                    return False
            finally:
                c.close()
        return True

    wait_for(ready)
    keys=[b64(f"{i:016x}".encode()) for i in range(args.keys)]
    value=b"x"*args.value_bytes
    c=client(0)
    for k in keys:
        request(c,"PUT","/v1/kv/"+k,value)
    c.close()

    def metrics():
        totals={}
        for i in range(voters):
            c=client(i)
            for line in request(c,"GET","/metrics").decode().splitlines():
                key,v=line.split()
                totals[key]=totals.get(key,0)+float(v)
            c.close()
        return totals

    def measure(mode,seconds):
        barrier=threading.Barrier(args.clients+1)
        def worker(i):
            rng=random.Random(args.seed+i)
            conn=client(i)
            samples=[]
            errors=0
            j=i
            barrier.wait()
            while time.perf_counter()<deadline:
                if args.distribution=="uniform":
                    idx=rng.randrange(args.keys)
                elif args.distribution=="sequential":
                    idx=j%args.keys
                    j+=args.clients
                else:
                    idx=rng.choices(range(args.keys),cum_weights=weights,k=1)[0]
                method="PUT" if mode=="write" or (mode=="mixed" and rng.random()>=args.read_fraction) else "GET"
                path="/v1/kv/"+keys[idx]
                if mode=="scan":
                    path="/v1/scan?limit=16&start="+keys[idx]
                start=time.perf_counter_ns()
                try:
                    request(conn,method,path,value if method=="PUT" else None)
                    samples.append(time.perf_counter_ns()-start)
                except (OSError,http.client.HTTPException):
                    errors+=1
                    conn.close()
            conn.close()
            return samples,errors

        with concurrent.futures.ThreadPoolExecutor(args.clients) as pool:
            jobs=[pool.submit(worker,i) for i in range(args.clients)]
            start=time.perf_counter()
            deadline=start+seconds
            barrier.wait()
            runs=[j.result() for j in jobs]
            elapsed=time.perf_counter()-start
        samples=[x for times,_ in runs for x in times]
        failures=sum(n for _,n in runs)
        return dict(name=mode,operation=mode,operations=len(samples)+failures,errors=failures,
                    durationSeconds=elapsed,throughputOpsPerSecond=len(samples)/elapsed,latency=summary(samples))

    weights=[]
    for i in range(args.keys):
        weights.append((weights[-1] if weights else 0)+1/(i+1))
    if matrix is not None:
        return matrix(measure, env, cfg)
    if args.warmup:
        measure("mixed",args.warmup)
    start=metrics()
    workloads=[measure(op,args.seconds) for op in ("read","write","mixed","scan")]
    stop=metrics()
    def delta(name):
        key="rivetkv_"+name+"_total"
        return int(stop[key]-start[key])
    return dict(schema="rivetkv.benchmark/v1",id=secrets.token_hex(8),name=args.name or cfg["mode"],
                createdAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                environment=env,config=cfg,workloads=workloads,
                cache=dict(hits=delta("cache_hits"),misses=delta("cache_misses")),
                bloom=dict(negatives=delta("bloom_negative"),positives=delta("bloom_positive"),
                           falsePositives=delta("bloom_false_positive")))


def isolated(args, matrix=None):
    processes=[]
    with tempfile.TemporaryDirectory() as root:
        try:
            return run(args, root, processes, matrix)
        finally:
            for proc in processes:
                proc.terminate()
            for proc in processes:
                try:
                    proc.wait(15)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--out",type=Path,default=Path("bin/benchmarks"))
    p.add_argument("--name")
    p.add_argument("--replicated",action="store_true")
    p.add_argument("--unsafe-async",action="store_true")
    p.add_argument("--no-bloom",action="store_true")
    p.add_argument("--distribution",choices=["uniform","sequential","zipfian"],default="uniform")
    p.add_argument("--read-fraction",type=float,default=0.5)
    for name,default in [("clients",2),("seconds",3),("warmup",1),("seed",42),("groups",1),
                         ("keys",128),("value-bytes",128),("mem-bytes",4194304),("cache-bytes",16777216),("compact-after",4)]:
        p.add_argument("--"+name,type=int,default=default)
    a=p.parse_args()
    if not (0<=a.read_fraction<=1 and 1<=a.clients<=128 and 1<=a.groups<=32 and a.keys>0 and
            0<=a.value_bytes<=4194304 and a.seconds>0 and a.warmup>=0 and
            (a.replicated and not a.unsafe_async or not a.replicated and a.groups==1)):
        p.error("Invalid configuration")
    result=isolated(a)
    a.out.mkdir(exist_ok=True,parents=True)
    index=a.out/"index.json"
    catalog=json.loads(index.read_text()) if index.exists() else dict(schema="rivetkv.benchmark.index/v1",results=[])
    entry={k:result[k] for k in ("id","name","createdAt")}
    entry["file"]=result["id"]+".json"
    (a.out/entry["file"]).write_text(json.dumps(result,indent=2))
    catalog["results"].append(entry)
    index.write_text(json.dumps(catalog,indent=2))
    print(a.out/entry["file"],[(w["operation"],w["operations"],w["errors"]) for w in result["workloads"]])
