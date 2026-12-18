"""Local-only orchestration for the dedicated RivetKV Compose lab."""
import base64
from concurrent.futures import ThreadPoolExecutor
import datetime
import http.client
import ipaddress
import json
import math
import os
import re
import secrets
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

PROJECT = "rivetkv-cluster"
IDS = (1, 2, 3)
NAMES = [f"{PROJECT}-node{i}-1" for i in IDS]
PREFIX = "/v1/lab/"
LOCK = threading.Lock()
WRITERS = {}
FAULTS = {}
ERRORS = {400: "invalid_request", 403: "lab_disabled", 404: "not_found",
          409: "conflict", 422: "unsupported", 500: "internal", 503: "unavailable"}


class Failure(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def require(condition, message="Invalid request", code=400):
    if not condition:
        raise Failure(code, message)


def docker(*args):
    # No shell, inherited Docker context, remote engine or browser-provided argv.
    try:
        return subprocess.run(["docker", "--host", "unix:///var/run/docker.sock", *args],
                              capture_output=True, text=True, check=True, timeout=15).stdout
    except (OSError, subprocess.SubprocessError) as exc:
        raise Failure(503, "Local Docker operation failed") from exc


def inspect():
    nodes = {}
    for c in json.loads(docker("container", "inspect", *NAMES)):
        cfg, host = c["Config"], c["HostConfig"]
        labels = cfg["Labels"]
        i = NAMES.index(c["Name"].lstrip("/")) + 1
        require(labels.get("com.docker.compose.project") == PROJECT and
                labels.get("com.docker.compose.service") == f"node{i}" and
                labels.get("rivetkv.lab") == "v1" and cfg["Image"] == "rivetkv-local:lab" and
                host["NetworkMode"] == PROJECT+"_default" and not host["Privileged"],
                "Expected dedicated RivetKV lab containers", 403)
        ports = host["PortBindings"]["8080/tcp"]
        require(len(ports) == 1 and ports[0]["HostIp"] == "127.0.0.1", "Nonlocal port", 403)
        state = c["State"]["Status"]
        status = {"running":"running","exited":"stopped","created":"stopped",
                  "restarting":"restarting"}.get(state,"unknown")
        net = c["NetworkSettings"]["Networks"].get(PROJECT+"_default", {})
        nodes[i] = dict(cid=c["Id"],port=int(ports[0]["HostPort"]),ip=net.get("IPAddress"),
                        id=i,container=status,startedAt=c["State"]["StartedAt"])
    require(set(nodes)==set(IDS),"Three lab voters required",503)
    return nodes


def execute(node, *args):
    return docker("exec","--user","0",node["cid"],*args)


def set_running(nodes, i, running):
    want = "running" if running else "stopped"
    require(nodes[i]["container"] != want, "Already "+want,409)
    require(not any(i in f.members for f in FAULTS.values()),"Clear the fault first",409)
    if running:
        docker("start",nodes[i]["cid"])
    else:
        docker("stop","--time","8",nodes[i]["cid"])
    nodes.update(inspect())
    require(nodes[i]["container"]==want,"Transition incomplete",503)


def members(body):
    kind = body.get("kind")
    require(kind in ("partition","latency","packet_loss"))
    sides = body.get("sides") if kind=="partition" else [body.get("targets")]
    require(isinstance(sides,list) and len(sides)>=(2 if kind=="partition" else 1))
    ids=[]
    for side in sides:
        require(isinstance(side,list) and side)
        for i in side:
            require(type(i) is int and i in IDS and i not in ids)
            ids.append(i)
    if kind=="partition":
        require(set(body)=={"kind","sides"} and set(ids)==set(IDS))
    elif kind=="latency":
        delay,jitter=body.get("delayMs"),body.get("jitterMs",0)
        require(set(body)<={"kind","targets","delayMs","jitterMs"} and
                type(delay) is int and 1<=delay<=3000 and type(jitter) is int and 0<=jitter<=delay)
    else:
        loss=body.get("lossPercent")
        require(set(body)=={"kind","targets","lossPercent"} and type(loss) in (float,int)
                and 0<loss<=100 and math.isfinite(loss))
    return ids


class Fault:
    def __init__(self,body,nodes):
        self.members=members(body)
        self.info=dict(body,id=secrets.token_hex(8),createdAt=now())
        self.rules=[]
        require(all(nodes[i]["container"]=="running" for i in self.members),"Node stopped",409)
        require(not any(set(f.members)&set(self.members) for f in FAULTS.values()),"Overlapping fault",409)
        if body["kind"]=="partition":
            # Block only peer RPC traffic. HTTP monitoring stays reachable.
            for side in body["sides"]:
                for i in side:
                    for j in set(IDS)-set(side):
                        dest=str(ipaddress.IPv4Address(nodes[j]["ip"]))
                        spec=["OUTPUT","-p","tcp","-d",dest,"--dport","9090","-m","comment",
                              "--comment","rivetkv-"+self.info["id"],"-j","DROP"]
                        self.rules.append((i,["iptables","-I",*spec],["iptables","-D",*spec],
                                           ["iptables","-C",*spec],""))
        else:
            args=(["delay",f'{body["delayMs"]}ms',f'{body.get("jitterMs",0)}ms']
                  if body["kind"]=="latency" else ["loss",f'{body["lossPercent"]}%'])
            for i in self.members:
                dev=["dev","eth0"]
                self.rules.append((i,["tc","qdisc","add",*dev,"root","handle","7a:","netem",*args],
                                   ["tc","qdisc","del",*dev,"root","handle","7a:"],
                                   ["tc","qdisc","show",*dev],"netem 7a:"))
        self.applied=[]

    def check(self,nodes):
        def confirmed(rule):
            i,_,_,probe,needle=rule
            require(needle in execute(nodes[i],*probe),"Fault could not be confirmed",503)
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(confirmed,self.applied))

    def install(self,nodes):
        try:
            # Serialize rules on one voter while configuring different voters in parallel.
            def apply_for(i):
                for rule in self.rules:
                    if rule[0]==i:
                        execute(nodes[i],*rule[1])
                        self.applied.append(rule)
            with ThreadPoolExecutor(max_workers=3) as pool:
                list(pool.map(apply_for,self.members))
            self.check(nodes)
        except Failure:
            self.clear(nodes)
            raise

    def clear(self,nodes):
        while self.applied:
            i,_,undo,_,_=self.applied[-1]
            if nodes[i]["container"]=="running":
                execute(nodes[i],*undo)
            self.applied.pop()
        FAULTS.pop(self.info["id"],None)


def capabilities(nodes):
    ipt=netem=False
    for node in nodes.values():
        if node["container"]!="running":
            continue
        try:
            execute(node,"iptables","-S","OUTPUT")
            ipt=True
        except Failure:
            pass
        try:
            # Query availability without changing a live queue.
            execute(node,"tc","qdisc","show","dev","eth0")
            netem=os.path.isdir("/sys/module/sch_netem")
        except Failure:
            pass
        break
    return dict(schema="rivetkv.lab.capabilities/v1",project=PROJECT,stopNode=True,startNode=True,
                latency=netem,packetLoss=netem,partition=ipt,writers=True,verify=True,restore=True)


def kv(ports,method,key,value=None,ttl=None):
    path="/v1/kv/"+key+("?ttl="+ttl if ttl else "")
    for port in ports:
        conn=http.client.HTTPConnection("127.0.0.1",port,timeout=3.5)
        try:
            conn.request(method,path,value,{"Idempotency-Key":key})
            response=conn.getresponse()
            data=response.read()
            if response.status in (200,204,404):
                return response.status,data
            if response.status==503:
                break
        except (OSError,http.client.HTTPException):
            continue
        finally:
            conn.close()
    raise Failure(503,"No successful response from voters")


class Writer:
    def __init__(self,config,nodes):
        prefix=config.get("keyPrefix")
        rate,size=config.get("ratePerSecond"),config.get("valueBytes")
        ttl=config.get("ttl","")
        require(set(config)<={"keyPrefix","ratePerSecond","valueBytes","ttl"} and
                type(rate) is int and 1<=rate<=100 and type(size) is int and 0<=size<=65536 and
                isinstance(prefix,str) and len(prefix.encode())<=48 and isinstance(ttl,str) and
                (not ttl or re.fullmatch(r"(?:[0-9]+(?:[.][0-9]+)?(?:ns|us|ms|s|m|h))+",ttl)))
        self.id=secrets.token_hex(8)
        self.config=config
        self.ports=[n["port"] for n in nodes.values()]
        self.stats=dict(config,id=self.id,startedAt=now(),running=True,attempted=0,acknowledged=0,failed=0)
        self.stop=threading.Event()
        self.lock=threading.Lock()
        self.keys=[]
        self.thread=threading.Thread(target=self.run,daemon=True)

    def state(self):
        with self.lock:
            return self.stats.copy()

    def value(self,key):
        return (key.encode()*(1+self.config["valueBytes"]//len(key)))[:self.config["valueBytes"]]

    def run(self):
        delay=1/self.config["ratePerSecond"]
        try:
            while not self.stop.is_set():
                start=time.monotonic()
                with self.lock:
                    i=self.stats["attempted"]
                    if i>=min(5000,4194304//(self.config["valueBytes"]+256)):
                        self.stats["lastError"]="Lab run size limit reached"
                        return
                    self.stats["attempted"]+=1
                raw=f'{self.config["keyPrefix"]}{self.id}-{i}'
                key=base64.urlsafe_b64encode(raw.encode()).rstrip(b"=").decode()
                try:
                    code,_=kv(self.ports,"PUT",key,self.value(key),self.config.get("ttl"))
                    require(code==204,"Write rejected",503)
                    with self.lock:
                        self.keys.append(key)
                        self.stats["acknowledged"]+=1
                        self.stats["lastAcknowledgedAt"]=now()
                except Failure as e:
                    with self.lock:
                        self.stats["failed"]+=1
                        self.stats["lastError"]=str(e)
                self.stop.wait(max(0,delay-(time.monotonic()-start)))
        finally:
            with self.lock:
                self.stats["running"]=False

    def halt(self):
        self.stop.set()
        self.thread.join(12)
        require(not self.thread.is_alive(),"Write still pending",503)


def verify(writers):
    start=time.monotonic()
    checked=missing=mismatch=0
    sample=[]
    for writer in writers:
        with writer.lock:
            keys=writer.keys.copy()
        for key in keys:
            require(time.monotonic()-start<52,"Verification exceeded time budget",503)
            code,data=kv(writer.ports,"GET",key)
            checked+=1
            if code==404:
                missing+=1
            elif data!=writer.value(key):
                mismatch+=1
            else:
                continue
            if len(sample)<20:
                sample.append(key)
    return dict(checked=checked,missing=missing,mismatched=mismatch,sample=sample,
                durationMs=round((time.monotonic()-start)*1000))


def state(nodes):
    for fault in FAULTS.values():
        fault.check(nodes)
    return dict(project=PROJECT,nodes=[{k:n[k] for k in ("id","container","startedAt")}
                for n in nodes.values()],faults=[f.info for f in FAULTS.values()],
                writers=[w.state() for w in WRITERS.values()])


def dispatch(method,path,body):
    nodes=inspect()
    if method=="GET" and path=="capabilities":
        return 200,capabilities(nodes)
    if method=="GET" and path=="state":
        return 200,state(nodes)
    node=re.fullmatch(r"nodes/([123])/(start|stop)",path)
    if method=="POST" and node:
        set_running(nodes,int(node[1]),node[2]=="start")
    elif method=="POST" and path=="faults":
        f=Fault(body,nodes)
        flag={"partition":"partition","latency":"latency","packet_loss":"packetLoss"}[body["kind"]]
        if flag!="partition":
            require(capabilities(nodes)[flag],"Fault mechanism unavailable",422)
        else:
            try:
                execute(nodes[1],"iptables","-S","OUTPUT")
            except Failure as exc:
                raise Failure(422,"Partition mechanism unavailable") from exc
        FAULTS[f.info["id"]]=f
        f.install(nodes)
        return 201,f.info
    elif method=="POST" and path=="writers":
        require(not any(w.state()["running"] for w in WRITERS.values()),"Writer active",409)
        w=Writer(body,nodes)
        WRITERS[w.id]=w
        w.thread.start()
        return 201,w.state()
    elif method=="DELETE" and path.startswith("writers/"):
        w=WRITERS.get(path[8:])
        require(w is not None,"Writer not found",404)
        w.halt()
        return 200,w.state()
    elif method=="POST" and path=="verify":
        require(set(body)<={"writerId"} and isinstance(body.get("writerId",""),str))
        if "writerId" in body:
            require(body["writerId"] in WRITERS,"Writer not found",404)
            return 200,verify([WRITERS[body["writerId"]]])
        return 200,verify(list(WRITERS.values()))
    elif method=="DELETE" and path.startswith("faults/"):
        require(path[7:] in FAULTS,"Fault not found",404)
        FAULTS[path[7:]].clear(nodes)
    elif (method,path) in (("DELETE","faults"),("POST","restore")):
        if method=="POST":
            for w in WRITERS.values():
                w.halt()
        for f in list(FAULTS.values()):
            f.clear(nodes)
        if method=="POST":
            for i in IDS:
                if nodes[i]["container"]=="stopped":
                    set_running(nodes,i,True)
    else:
        raise Failure(404,"Unknown lab operation")
    return 200,state(nodes)


class Handler(BaseHTTPRequestHandler):
    def handle_request(self):
        try:
            self.connection.settimeout(5)
            host=self.headers.get("Host","")
            origin=self.headers.get("Origin")
            require(os.getenv("RIVETKV_LAB")=="1" and
                    re.fullmatch(r"(?:127\.0\.0\.1|localhost):(?:8090|5173|4173)",host) and
                    (not origin or origin=="http://"+host) and
                    self.headers.get("Sec-Fetch-Site","same-origin") in ("same-origin","none"),
                    "Lab disabled or nonlocal request",403)
            require(self.path.startswith(PREFIX) and not urlsplit(self.path).query,"Unknown path",404)
            length=int(self.headers.get("Content-Length","0"))
            require(0<=length<=8192 and not self.headers.get("Transfer-Encoding"))
            body=json.loads(self.rfile.read(length)) if length else {}
            require(isinstance(body,dict))
            with LOCK:
                code,data=dispatch(self.command,self.path[len(PREFIX):],body)
        except Failure as e:
            code=e.code
            data={"error":{"code":ERRORS[code],"message":str(e)}}
        except (ValueError,TypeError,OverflowError):
            code,data=400,{"error":{"code":"invalid_request","message":"Invalid lab request"}}
        except Exception:
            code,data=500,{"error":{"code":"internal","message":"Unable to determine lab state"}}
        raw=json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    do_POST=do_DELETE=do_GET=handle_request


if __name__=="__main__":
    import signal
    def shutdown(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,shutdown)
    server=ThreadingHTTPServer(("127.0.0.1",8090),Handler)
    if os.getenv("RIVETKV_LAB")=="1" and not os.path.isdir("/sys/module/sch_netem"):
        # Trigger module autoload inside a dedicated lab container only.
        try:
            voter=inspect()[1]
            execute(voter,"tc","qdisc","add","dev","lo","root","handle","7b:","netem","delay","1ms")
            execute(voter,"tc","qdisc","del","dev","lo","root","handle","7b:")
        except Failure:
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        with LOCK:
            for w in WRITERS.values():
                w.halt()
            if FAULTS:
                current=inspect()
                for f in list(FAULTS.values()):
                    f.clear(current)
    finally:
        server.server_close()
