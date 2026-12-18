import { recorded } from '../api/recording';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, KeyRound, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { describeError } from '../api/http';
import { MAX_KEY_BYTES, nextScanStart, scan } from '../api/kv';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Panel } from '../components/ui/Panel';
import { Select } from '../components/ui/Select';
import { EmptyState, ErrorNotice } from '../components/ui/States';
import { DeleteDialog } from '../features/keys/DeleteDialog';
import { EntryDialog } from '../features/keys/EntryDialog';
import { KeyTable } from '../features/keys/KeyTable';
import { ValueViewer } from '../features/keys/ValueViewer';
import { useTargetNode } from '../hooks/useTargetNode';
import { bytesToBase64Url } from '../utils/base64';
import { bytesEqual, decodeText, parseBytes, prefixEnd, toHex, type ByteFormat } from '../utils/bytes';
import { formatBytes } from '../utils/format';

type Mode = 'prefix' | 'range';
interface Applied { start?: Uint8Array; end?: Uint8Array; limit: number }

const input = 'h-8 min-w-0 rounded border border-line-strong bg-canvas px-2 font-mono text-[13px] text-fg placeholder:text-fg-dim hover:border-fg-dim';
const enc = (b?: Uint8Array) => (b ? bytesToBase64Url(b) : '');

export function KeyBrowserPage() {
  const { node, auto } = useTargetNode();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<Mode>('prefix');
  const [format, setFormat] = useState<ByteFormat>('text');
  const [prefix, setPrefix] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(50);
  const [formError, setFormError] = useState<string | null>(null);

  const [applied, setApplied] = useState<Applied>({ limit: 50 });
  const [cursors, setCursors] = useState<Array<Uint8Array | undefined>>([undefined]);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Uint8Array | null>(null);
  const [dialog, setDialog] = useState<'add' | 'edit' | 'delete' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const start = page === 0 ? applied.start : cursors[page];
  const result = useQuery({
    queryKey: ['kv-scan', node?.id, enc(start), enc(applied.end), applied.limit],
    queryFn: ({ signal }) => scan(node!, { start, end: applied.end, limit: applied.limit, signal }),
    enabled: node !== null,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const items = result.data?.items ?? [];
  const current = useMemo(() => (selected ? items.find((i) => bytesEqual(i.key, selected)) ?? null : null), [items, selected]);
  const last = items.at(-1);
  const next = last ? nextScanStart(last.key) : null;

  const search = (e: FormEvent) => {
    e.preventDefault();
    const parse = (text: string) => (text === '' ? { ok: true as const, bytes: undefined } : parseBytes(text, format));
    let nextApplied: Applied;
    if (mode === 'prefix') {
      const p = parse(prefix);
      if (!p.ok) return setFormError(p.error);
      nextApplied = { start: p.bytes, end: p.bytes ? prefixEnd(p.bytes) : undefined, limit };
    } else {
      const a = parse(from);
      const b = parse(to);
      if (!a.ok) return setFormError(`Start: ${a.error}`);
      if (!b.ok) return setFormError(`End: ${b.error}`);
      nextApplied = { start: a.bytes, end: b.bytes, limit };
    }
    if ((nextApplied.start?.length ?? 0) > MAX_KEY_BYTES || (nextApplied.end?.length ?? 0) > MAX_KEY_BYTES) return setFormError(`Bounds are limited to ${MAX_KEY_BYTES} bytes`);
    setFormError(null);
    setApplied(nextApplied);
    setCursors([undefined]);
    setPage(0);
    setSelected(null);
  };

  const reset = () => {
    setPrefix(''); setFrom(''); setTo(''); setFormError(null);
    setApplied({ limit }); setCursors([undefined]); setPage(0); setSelected(null);
  };

  const goNext = () => {
    if (!next) return;
    setCursors((c) => [...c.slice(0, page + 1), next]);
    setPage(page + 1);
    setSelected(null);
  };

  const changed = (message: string) => {
    setNotice(message);
    void queryClient.invalidateQueries({ queryKey: ['kv-scan'] });
  };

  return (
    <>
      <PageHeader
        title="Key browser"
        description={recorded?'Browse the final keys from the recorded run. Local mode also supports writes, TTLs and deletion.':node ? <>Requests go to <span className="font-mono">{node.name}</span>{auto ? ' (first reachable node; change it in the top bar)' : ''}. In cluster mode reads and scans pass through Raft and need quorum.</> : 'No node configured'}
        actions={!recorded&&<Button variant="primary" onClick={() => setDialog('add')} disabled={!node}><Plus className="size-3.5" aria-hidden="true" />Add key</Button>}
      />

      <form onSubmit={search} className="mb-3 flex flex-wrap items-end gap-2 rounded border border-line bg-surface p-3">
        <Select label="Search type" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          <option value="prefix">Key prefix</option>
          <option value="range">Key range</option>
        </Select>
        <Select label="Bound format" value={format} onChange={(e) => setFormat(e.target.value as ByteFormat)}>
          <option value="text">UTF-8 text</option>
          <option value="hex">Hex bytes</option>
        </Select>
        {mode === 'prefix' ? (
          <label className="min-w-48 flex-1">
            <span className="sr-only">Key prefix</span>
            <input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Prefix, empty for all keys" spellCheck={false} className={`${input} w-full`} />
          </label>
        ) : (
          <>
            <label className="min-w-40 flex-1"><span className="sr-only">Start key, inclusive</span><input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Start (inclusive)" spellCheck={false} className={`${input} w-full`} /></label>
            <label className="min-w-40 flex-1"><span className="sr-only">End key, exclusive</span><input value={to} onChange={(e) => setTo(e.target.value)} placeholder="End (exclusive)" spellCheck={false} className={`${input} w-full`} /></label>
          </>
        )}
        <Select label="Keys per page" value={String(limit)} onChange={(e) => setLimit(Number(e.target.value))}>
          {[25, 50, 100, 250, 500].map((n) => <option key={n} value={n}>{n} per page</option>)}
        </Select>
        <Button type="submit"><Search className="size-3.5" aria-hidden="true" />Search</Button>
        <Button onClick={reset}>Reset</Button>
        {formError ? <p role="alert" className="basis-full text-xs text-bad">{formError}</p> : null}
      </form>

      {notice ? (
        <p role="status" className="mb-3 flex items-center justify-between rounded border border-ok/40 bg-ok/10 px-3 py-1.5 text-xs text-fg">
          <span className="font-mono">{notice} {notice.match(/request ([\w-]+)/)?.[1] && <Link className="text-rivet-strong underline" to={'/requests?id='+notice.match(/request ([\w-]+)/)?.[1]+'&node='+node?.id}>Inspect trace</Link>}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-fg-muted hover:text-fg">Dismiss</button>
        </p>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Panel
          title="Keys"
          description={result.data ? `Page ${page + 1}, ${items.length} key${items.length === 1 ? '' : 's'}${result.data.requestId ? `, request ${result.data.requestId}` : ''}` : undefined}
          flush
          actions={
            <div className="flex items-center gap-1">
              <Button onClick={() => { setPage(page - 1); setSelected(null); }} disabled={page === 0} aria-label="Previous page" className="px-2"><ChevronLeft className="size-4" aria-hidden="true" /></Button>
              <Button onClick={goNext} disabled={!next || result.isFetching} aria-label="Next page" className="px-2"><ChevronRight className="size-4" aria-hidden="true" /></Button>
            </div>
          }
        >
          {result.isError ? (
            <div className="p-3"><ErrorNotice title="Could not scan keys">{describeError(result.error)}</ErrorNotice></div>
          ) : result.isPending ? (
            <p className="px-3 py-6 text-center text-xs text-fg-muted" aria-busy="true">Scanning</p>
          ) : items.length === 0 ? (
            <EmptyState icon={KeyRound} title={page > 0 ? 'No further keys' : 'No keys in this range'}>
              {page > 0 ? 'Pages can be shorter than the page size, so an empty page is how the end of a range shows.' : 'Add a key, or widen the prefix or range.'}
            </EmptyState>
          ) : (
            <KeyTable items={items} selected={selected} onSelect={setSelected} />
          )}
        </Panel>

        <Panel title="Entry" description={current ? `${formatBytes(current.value.length)}, key ${current.key.length} bytes` : undefined}>
          {current ? (
            <div className="flex flex-col gap-3">
              <div>
                <p className="mb-1 text-xs text-fg-muted">Key</p>
                <p className="break-all font-mono text-[13px]">{decodeText(current.key) ?? <span className="text-fg-muted">binary</span>}</p>
                <p className="mt-0.5 break-all font-mono text-xs text-fg-dim">hex {toHex(current.key, '')} / base64url {bytesToBase64Url(current.key)}</p>
              </div>
              <ValueViewer value={current.value} />
              <p className="text-xs text-fg-dim">The scan API does not return TTLs.</p>
              <div className="flex gap-2">
                <Button hidden={recorded} onClick={() => setDialog('edit')}><Pencil className="size-3.5" aria-hidden="true" />Edit value</Button>
                <Button hidden={recorded} variant="danger" onClick={() => setDialog('delete')}><Trash2 className="size-3.5" aria-hidden="true" />Delete</Button>
              </div>
            </div>
          ) : (
            <EmptyState icon={KeyRound} title="No key selected">Select a key to see its value as text, JSON, hex or Base64.</EmptyState>
          )}
        </Panel>
      </div>

      {dialog === 'add' && node ? <EntryDialog node={node} onClose={() => setDialog(null)} onSaved={changed} /> : null}
      {dialog === 'edit' && node && current ? <EntryDialog node={node} initial={current} onClose={() => setDialog(null)} onSaved={changed} /> : null}
      {dialog === 'delete' && node && current ? <DeleteDialog node={node} keyBytes={current.key} onClose={() => setDialog(null)} onDeleted={(m) => { setSelected(null); changed(m); }} /> : null}
    </>
  );
}
