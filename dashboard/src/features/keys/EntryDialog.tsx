import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { putValue, MAX_KEY_BYTES, MAX_VALUE_BYTES } from '../../api/kv';
import { describeError } from '../../api/http';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { ErrorNotice } from '../../components/ui/States';
import { Dialog } from '../../components/ui/Dialog';
import type { NodeEndpoint } from '../../types/api';
import { decodeText, isGoDuration, parseBytes, toHex, type ByteFormat } from '../../utils/bytes';

const field = 'w-full rounded border border-line-strong bg-canvas px-2 py-1.5 font-mono text-[13px] text-fg placeholder:text-fg-dim hover:border-fg-dim';

export function EntryDialog({ node, initial, onClose, onSaved }: {
  node: NodeEndpoint;
  /** Present when editing an existing key. */
  initial?: { key: Uint8Array; value: Uint8Array };
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const editing = initial !== undefined;
  const keyText = initial ? decodeText(initial.key) : null;
  const valueText = initial ? decodeText(initial.value) : null;

  const [keyFormat, setKeyFormat] = useState<ByteFormat>(initial && keyText === null ? 'hex' : 'text');
  const [key, setKey] = useState(initial ? (keyText ?? toHex(initial.key)) : '');
  const [valueFormat, setValueFormat] = useState<ByteFormat>(initial && valueText === null ? 'hex' : 'text');
  const [value, setValue] = useState(initial ? (valueText ?? toHex(initial.value)) : '');
  const [ttl, setTtl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      const k = parseBytes(key, keyFormat);
      if (!k.ok) throw new Error(`Key: ${k.error}`);
      if (k.bytes.length < 1 || k.bytes.length > MAX_KEY_BYTES) throw new Error(`Key must be 1 to ${MAX_KEY_BYTES} bytes (it is ${k.bytes.length})`);
      const v = parseBytes(value, valueFormat);
      if (!v.ok) throw new Error(`Value: ${v.error}`);
      if (v.bytes.length > MAX_VALUE_BYTES) throw new Error('Value exceeds the 4 MiB limit');
      const duration = ttl.trim();
      if (duration !== '' && !isGoDuration(duration)) throw new Error('TTL must be a duration such as 30s, 5m or 1h30m');
      const requestId = await putValue(node, k.bytes, v.bytes, { ttl: duration === '' || /^0+(\.0*)?[a-z\u00b5\u03bc]*$/.test(duration) ? undefined : duration });
      return requestId;
    },
    onSuccess: (requestId) => {
      onSaved(`Saved${requestId ? ` (request ${requestId})` : ''}`);
      onClose();
    },
    onError: (error) => setProblem(describeError(error)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    save.mutate();
  };

  return (
    <Dialog title={editing ? 'Edit value' : 'Add key'} onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="entry-key" className="text-xs text-fg-muted">Key</label>
            <Select label="Key format" value={keyFormat} disabled={editing} onChange={(e) => setKeyFormat(e.target.value as ByteFormat)} className="h-6 text-xs">
              <option value="text">UTF-8 text</option>
              <option value="hex">Hex bytes</option>
            </Select>
          </div>
          <input id="entry-key" value={key} onChange={(e) => setKey(e.target.value)} readOnly={editing} required autoFocus={!editing} spellCheck={false} autoComplete="off" placeholder={keyFormat === 'hex' ? 'e.g. 63 69 74 79' : 'e.g. city'} className={`${field} ${editing ? 'opacity-70' : ''}`} />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="entry-value" className="text-xs text-fg-muted">Value</label>
            <Select label="Value format" value={valueFormat} onChange={(e) => setValueFormat(e.target.value as ByteFormat)} className="h-6 text-xs">
              <option value="text">UTF-8 text</option>
              <option value="hex">Hex bytes</option>
            </Select>
          </div>
          <textarea id="entry-value" value={value} onChange={(e) => setValue(e.target.value)} rows={7} spellCheck={false} autoFocus={editing} placeholder={valueFormat === 'hex' ? 'e.g. de ad be ef' : 'Raw value. JSON is stored exactly as typed.'} className={field} />
        </div>

        <div>
          <label htmlFor="entry-ttl" className="mb-1 block text-xs text-fg-muted">Time to live (optional)</label>
          <input id="entry-ttl" value={ttl} onChange={(e) => setTtl(e.target.value)} spellCheck={false} autoComplete="off" placeholder="30s, 5m, 1h30m" className={`${field} max-w-48`} aria-describedby="ttl-hint" />
          <p id="ttl-hint" className="mt-1 text-xs text-fg-dim">
            {editing ? 'The API cannot report a key\u2019s current TTL. Saving without one removes any expiry.' : 'Leave empty for no expiry. Uses Go duration syntax.'}
          </p>
        </div>

        {problem ? <ErrorNotice title="Not saved">{problem}</ErrorNotice> : null}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-fg-dim">Sent to {node.name}</span>
          <div className="flex gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={save.isPending}>{save.isPending ? 'Saving' : 'Save'}</Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
