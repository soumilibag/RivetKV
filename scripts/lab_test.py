"""Run only on the isolated lab with test ports 18881..18883."""
import http.client
import json
import os
import threading
import time
import lab


def call(port,path,method="GET",data=None,status=200,origin=None):
    headers={}
    if origin:
        headers["Origin"]=origin
    if isinstance(data,dict):
        data=json.dumps(data)
        headers["Content-Type"]="application/json"
    c=http.client.HTTPConnection("127.0.0.1",port,timeout=60)
    try:
        c.request(method,path,data,headers)
        r=c.getresponse()
        raw=r.read()
        assert r.status==status,(path,r.status,raw[:140])
        return (json.loads(raw) if raw and "application/json" in r.getheader("Content-Type","") else raw,r.getheader("X-Request-ID"))
    finally:
        c.close()


def run():
    ports=[18881,18882,18883]
    assert sorted(n["port"] for n in lab.inspect().values())==ports
    port=18881
    cluster=call(port,"/v1/cluster")[0]
    leader=cluster["groups"][0]["leader"]
    assert leader in lab.IDS
    port=ports[leader%3]
    _,rid=call(port,"/v1/kv/dGVzdA","PUT",b"value",204)
    trace=call(port,"/v1/traces/"+rid)[0]
    stages=[e["stage"] for e in trace["events"]]
    print("Forwarded trace:",stages,flush=True)
    assert {"raft_append","raft_replicate","raft_commit","apply","wal_append","memtable_insert","leader_forward"}<=set(stages)
    assert "wal_sync" not in stages
    assert next(e["node"] for e in trace["events"] if e["stage"]=="apply")==leader
    assert call(port,"/v1/traces?method=PUT&key=dGVzdA")[0]["traces"][0]["requestId"]==rid
    assert any(e["type"]=="raft.leader_elected" for e in call(18880+leader,"/v1/events")[0]["events"])

    def api(path,method="GET",body=None,status=200):
        return call(8090,"/v1/lab/"+path,method,body,status)[0]

    call(8090,"/v1/lab/state",origin="http://untrusted.invalid",status=403)
    print(api("capabilities"),flush=True)
    api("faults","POST",dict(kind="packet_loss",targets=[9],lossPercent=100),400)
    api("nodes/4/stop","POST",status=404)
    writer=api("writers","POST",dict(ratePerSecond=4,keyPrefix="test",valueBytes=16),201)
    time.sleep(1.2)
    w=api("writers/"+writer["id"],"DELETE")
    assert w["acknowledged"] and w["acknowledged"]==w["attempted"]
    for f in (dict(kind="latency",targets=[1],delayMs=25,jitterMs=2),
              dict(kind="packet_loss",targets=[2],lossPercent=10),
              dict(kind="partition",sides=[[leader],[i for i in lab.IDS if i!=leader]])):
        begin=time.monotonic()
        fault=api("faults","POST",f,201)
        print(f["kind"],"setup seconds",round(time.monotonic()-begin,2),flush=True)
        assert api("state")["faults"]==[fault]
        api("faults","POST",f,409)
        if f["kind"]=="partition":
            time.sleep(2)
            assert call(port,"/v1/cluster")[0]["groups"][0]["leader"] not in (0,leader)
            call(18880+leader,"/v1/kv/dGVzdA",status=503)
        api("faults/"+fault["id"],"DELETE")
        print(f["kind"],"confirmed and cleared",flush=True)
    state=api("nodes/3/stop","POST")
    assert any(n["id"]==3 and n["container"]=="stopped" for n in state["nodes"])
    api("nodes/3/stop","POST",status=409)
    state=api("restore","POST")
    assert all(n["container"]=="running" for n in state["nodes"])
    time.sleep(2)
    result=api("verify","POST",dict(writerId=w["id"]))
    assert result["checked"]==w["acknowledged"] and not result["missing"] and not result["mismatched"]
    print("Read-back",result)


if __name__=="__main__":
    os.environ["RIVETKV_LAB"]="1"
    server=lab.ThreadingHTTPServer(("127.0.0.1",8090),lab.Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        run()
    finally:
        server.shutdown()
        server.server_close()
        if lab.FAULTS or lab.WRITERS:
            lab.dispatch("POST","restore",{})
