import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CircuitBoard,
  Database,
  HardDrive,
  Menu,
  Network,
  ShieldCheck,
  Timer,
  X,
  Activity,
} from 'lucide-react';
import { capture } from '../api/recording';
import { LogoMark } from '../components/Logo';
import ClusterArt from './ClusterArt';
import raw from './samples.csv?raw';
import '@fontsource-variable/space-grotesk';
import './site.css';

const github = 'https://github.com/soumilibag/RivetKV';
const docs = github + '/blob/main/docs/';
function GitIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .7a11.6 11.6 0 0 0-3.67 22.6c.58.1.79-.25.79-.56v-2.2c-3.24.7-3.92-1.38-3.92-1.38-.53-1.35-1.29-1.7-1.29-1.7-1.06-.72.08-.71.08-.71 1.17.08 1.79 1.2 1.79 1.2 1.04 1.78 2.73 1.27 3.4.97.11-.75.41-1.27.74-1.56-2.59-.3-5.31-1.3-5.31-5.74 0-1.28.46-2.31 1.2-3.13-.12-.29-.52-1.47.12-3.07 0 0 .98-.31 3.2 1.19a11.1 11.1 0 0 1 5.83 0c2.22-1.5 3.2-1.19 3.2-1.19.64 1.6.24 2.78.12 3.07.75.82 1.2 1.85 1.2 3.13 0 4.46-2.73 5.43-5.32 5.73.42.36.79 1.07.79 2.15v3.24c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z" />
    </svg>
  );
}
function Brand() {
  return (
    <Link className="brand" to="/" onClick={() => window.scrollTo(0, 0)}>
      <LogoMark size={30} />
      <span>
        Rivet<span>KV</span>
      </span>
    </Link>
  );
}
function Launch({ primary = false }: { primary?: boolean }) {
  return (
    <Link className={primary ? 'cta primary' : 'cta small'} to="/overview">
      Launch demo {primary ? <ArrowRight /> : <ArrowUpRight />}
    </Link>
  );
}

const steps = [
  [
    Network,
    'Route to the leader',
    'Any voter accepts the request. A CRC32 hash selects the shard, then the receiving voter forwards the write to its leader.',
    ['client_request', 'shard_select', 'leader_forward'],
  ],
  [
    CircuitBoard,
    'Replicate the entry',
    'The leader persists a log entry and sends it to the other voters over gRPC. Each follower checks the preceding index and term.',
    ['raft_append', 'raft_replicate'],
  ],
  [
    ShieldCheck,
    'Commit with a majority',
    'In this three-voter group, the leader needs one durable follower acknowledgement before it can commit the new entry.',
    ['raft_majority_ack', 'raft_commit'],
  ],
  [
    Database,
    'Apply to storage',
    'The leader applies the committed write to the local LSM tree before returning HTTP 204. After a restart the journal rebuilds that view.',
    ['wal_append', 'memtable_insert', 'apply', 'client_response'],
  ],
] as const;
function Architecture() {
  const [stage, select] = useState(0);
  const { data, isError } = useQuery({
    queryKey: ['recording'],
    queryFn: capture,
    staleTime: Infinity,
    retry: false,
  });
  const trace = data?.traces.find(
    (t) => t.method === 'PUT' && t.httpStatus === 204 && t.events.some((e) => e.stage === 'leader_forward'),
  );
  return (
    <section id="architecture" className="site-section wrap">
      <div className="eyebrow">Architecture</div>
      <h2>Follow a write through the cluster.</h2>
      <div className="split">
        <div className="steps">
          {steps.map(([Icon, title, detail], i) => (
            <button key={title} aria-expanded={i === stage} onClick={() => select(i)}>
              <Icon />
              <span>
                {title}
                {stage === i && <small>{detail}</small>}
              </span>
              <span className="step-index">0{i + 1}</span>
            </button>
          ))}
        </div>
        <div className="terminal">
          <div className="term-header">
            <span>
              <b /> Recorded trace
            </span>
            <span>Group {trace?.group ?? '—'}</span>
          </div>
          {trace ? (
            <>
              <div className="trace-key">
                <strong>PUT</strong> {trace.key && atob(trace.key.replace(/-/g, '+').replace(/_/g, '/'))}
              </div>
              <div aria-live="polite">
                {trace.events
                  .filter((e) =>
                    steps.some((s, i) => i <= stage && (s[3] as readonly string[]).includes(e.stage)),
                  )
                  .map((e) => (
                    <div
                      className="event-line"
                      key={e.seq}
                      data-active={(steps[stage]![3] as readonly string[]).includes(e.stage)}
                    >
                      <span>N0{e.node}</span>
                      <span>{e.stage}</span>
                      <span>+{(e.startNs / 1e6).toFixed(2)} ms</span>
                    </div>
                  ))}
              </div>
              <div className="trace-end">
                <span>
                  HTTP {trace.httpStatus} · {(trace.durationNs / 1e6).toFixed(2)} ms
                </span>
                <Link to={'/requests?node=' + trace.node + '&id=' + trace.requestId}>
                  Inspect trace <ArrowRight />
                </Link>
              </div>
            </>
          ) : (
            <p>{isError || data ? 'Trace unavailable' : 'Reading trace…'}</p>
          )}
        </div>
      </div>
    </section>
  );
}

const samples = raw
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.split(','));
const attempts = samples.reduce((n, row) => n + Number(row[8]), 0);
const metrics = { Throughput: 10, 'p50 latency': 11, 'p95 latency': 12, 'p99 latency': 13 };
function Benchmarks() {
  const [metric, setMetric] = useState<keyof typeof metrics>('Throughput');
  const [fraction, setFraction] = useState('0.9');
  const [keys, setKeys] = useState('1024');
  const rate = metric === 'Throughput';
  const series = [1, 4, 8, 16, 32].map((clients) => ({
    clients,
    values: ['single-node', 'replicated'].map((mode) => {
      const values = samples
        .filter(
          (row) => row[1] === mode && row[2] === keys && Number(row[4]) === clients && row[5] === fraction,
        )
        .map((row) => Number(row[metrics[metric]]))
        .sort((a, b) => a - b);
      return values[1]! / (rate ? 1 : 1e6);
    }),
  }));
  const max = Math.max(...series.flatMap((s) => s.values));
  return (
    <section id="benchmarks" className="wrap site-section">
      <div className="eyebrow">Benchmarks</div>
      <h2>What does replication cost?</h2>
      <p className="prose">
        Compare a single server with three Raft voters on one WSL2 host. Each bar shows the median of three
        runs. Replicated reads also need a majority.
      </p>
      <div className="chart">
        <div className="chart-tools">
          <div>
            <span>Standalone</span>
            <span>Replicated</span>
          </div>
          <div>
            <select
              aria-label="Metric"
              value={metric}
              onChange={(e) => setMetric(e.target.value as keyof typeof metrics)}
            >
              {Object.keys(metrics).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <select aria-label="Read ratio" value={fraction} onChange={(e) => setFraction(e.target.value)}>
              <option value="0.9">90% reads</option>
              <option value="0.1">10% reads</option>
            </select>
            <select aria-label="Dataset" value={keys} onChange={(e) => setKeys(e.target.value)}>
              <option value="1024">1,024 keys</option>
              <option value="128">128 keys</option>
            </select>
          </div>
        </div>
        <div className="bars" aria-live="polite">
          {series.map((s) => (
            <div className="bar-row" key={s.clients}>
              <span>
                {s.clients} {s.clients === 1 ? 'client' : 'clients'}
              </span>
              <div>
                {s.values.map((v, i) => (
                  <div key={i}>
                    <i style={{ width: (100 * v) / max + '%' }} />
                    <span>
                      <span className="sr-only">{i ? 'Replicated' : 'Standalone'} </span>
                      {v.toLocaleString('en-US', {
                        minimumFractionDigits: rate ? 1 : 2,
                        maximumFractionDigits: rate ? 1 : 2,
                      })}{' '}
                      {rate ? 'ops/s' : 'ms'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="chart-end">
          128-byte values · 3 s per run · HTTP/1.1
          <a href={docs + 'BENCHMARKS.md'}>
            Methodology <ArrowUpRight />
          </a>
        </div>
      </div>
    </section>
  );
}

export default function Landing() {
  const [menu, open] = useState(false);
  const location = useLocation();
  useEffect(() => {
    const target = document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [location]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);
  return (
    <div className="home">
      <header className="top">
        <div className="wrap">
          <Brand />
          <nav aria-label="Website" className={menu ? 'expanded' : ''} onClick={() => open(false)}>
            <Link to="/#architecture">Architecture</Link>
            <Link to="/#benchmarks">Benchmarks</Link>
            <a href={docs + 'DISTRIBUTED_SYSTEMS.md'}>
              Docs <ArrowUpRight />
            </a>
          </nav>
          <div className="nav-right">
            <a href={github} className="repo" aria-label="GitHub repository">
              <GitIcon />
              GitHub
            </a>
            <Launch />
            <button
              aria-label={menu ? 'Close menu' : 'Open menu'}
              aria-expanded={menu}
              className="mobile-toggle"
              onClick={() => open(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="hero wrap">
          <div className="intro">
            <div className="eyebrow">Distributed key-value store</div>
            <h1>
              Rivet<span>KV</span>
            </h1>
            <p>
              A distributed database built from scratch in Go. Explore Raft consensus, LSM-tree storage, and
              recovery after a leader fails.
            </p>
            <div className="buttons">
              <Launch primary />
              <a className="cta" href={github}>
                <GitIcon /> View on GitHub
              </a>
            </div>
          </div>
          <ClusterArt />
        </div>
        <div className="facts">
          <div className="wrap">
            {(
              [
                [Activity, attempts.toLocaleString('en-US'), 'Requests measured'],
                [HardDrive, '1,440', 'Writes recovered'],
                [ShieldCheck, '15', 'Leader crashes tested'],
                [Timer, '679 ms', 'Median leader replacement'],
              ] as const
            ).map(([Icon, n, label]) => (
              <div className="fact" key={label}>
                <Icon />
                <div>
                  <strong>{n}</strong>
                  <span>{label}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <Architecture />
        <Benchmarks />
        <div className="outro">
          <div className="wrap">
            <div>
              <h2>See Raft recover.</h2>
              <p>Step through a real three-voter recording, right in your browser.</p>
            </div>
            <Link className="cta primary" to="/failure-lab">
              Open Failure Lab <ArrowRight />
            </Link>
          </div>
        </div>
      </main>
      <footer className="wrap">
        <Brand />
        <a href={docs + 'TESTING.md'}>
          <BookOpen /> Test reports
        </a>
        <a href={github}>
          <GitIcon /> GitHub
        </a>
      </footer>
    </div>
  );
}
