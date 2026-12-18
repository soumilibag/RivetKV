"""Record a disposable three-voter run for the read-only portfolio build."""
import json
import tempfile
import http.client
import time
from pathlib import Path
from cluster_test import Cluster, wait_for, b64

with tempfile.TemporaryDirectory() as root:
    c=Cluster(root,1)
    frames=[]
    events={}
    traces={}
    def fetch(i,path):
        return json.loads(c.request(i,"GET",suffix="") if path=="/v1/cluster" else raw(i,path))
    def raw(i,path):
        h=http.client.HTTPConnection("127.0.0.1",c.http[i-1],timeout=5)
        try:
            h.request("GET",path)
            r=h.getresponse()
            if path=="/health":
                return r.status==200
            assert r.status==200
            return r.read().decode()
        finally:
            h.close()

    def frame(title=""):
        nodes=[]
        for i in sorted(c.nodes):
            status=fetch(i,"/v1/cluster")
            nodes.append(dict(id=i,status=status,healthOk=raw(i,'/health'),metrics=raw(i,"/metrics")))
            for event in fetch(i,"/v1/events?limit=1000")["events"]:
                events[i,event["seq"]]=event
        frames.append(dict(at=int(time.time()*1000),title=title,nodes=nodes))

    def capture_traces():
        for i in c.nodes:
            for t in fetch(i,"/v1/traces?limit=12")["traces"]:
                rid=t["requestId"]
                if rid not in traces:
                    traces[rid]=fetch(i,"/v1/traces/"+rid)

    try:
        for i in (1,2,3):
            c.start(i)
        old=wait_for(c.stable)[0]["leader"]
        frame("Healthy cluster")
        def writes(n):
            for j in range(n):
                i=list(c.nodes)[j%len(c.nodes)]
                key=f"inventory/sku-{len(frames):02d}-{j:02d}".encode()
                value=json.dumps(dict(item=key.decode().split("/")[1],units=j*3+7,warehouse="east")).encode()
                c.request(i,"PUT",key,value,code=204)
        for n in [2,5,9,4,7,3]:
            writes(n)
            time.sleep(.35)
            frame("Continuous writes" if n==2 else "")
        capture_traces()
        c.stop(old)
        frame(f"Node {old} stopped")
        leader=wait_for(c.stable)[0]["leader"]
        frame(f"Node {leader} elected")
        for n in [4,8,5,7]:
            writes(n)
            time.sleep(.35)
            frame("Majority accepts writes" if n==4 else "")
        c.start(old)
        wait_for(c.stable)
        frame("Follower caught up")
        capture_traces()
        for i in list(c.nodes):
            if i!=leader:
                c.stop(i)
        frame("Quorum lost")
        c.request(leader,"GET",b"inventory/sku-01-00",code=503)
        frame("Read rejected with HTTP 503")
        capture_traces()
        for i in (1,2,3):
            if i!=leader:
                c.start(i)
        wait_for(c.stable)
        rows=json.loads(c.request(leader,"SCAN",suffix="?limit=1000"))
        assert len(rows)==54
        frame("Quorum restored")
        for n in [2,5,9,4,7,3,8,5]:
            for j in range(n):
                key=f"inventory/sku-01-0{j%2}".encode()
                assert c.request(j%3+1,"GET",key)
            time.sleep(.35)
            frame()
        c.request(leader%3+1,"PUT",b"release/channel",b"stable",code=204)
        rows=json.loads(c.request(leader,"SCAN",suffix="?limit=1000"))
        assert len(rows)==55
        wait_for(c.stable)
        frame(f"{len(rows)} keys readable")
        capture_traces()
        data=dict(frames=frames,events=list(events.values()),traces=list(traces.values()),rows=rows)
        Path("dashboard/public/replay.json").write_text(json.dumps(data,separators=(",",":")))
        print({k:len(v) for k,v in data.items()})
    finally:
        c.close()
