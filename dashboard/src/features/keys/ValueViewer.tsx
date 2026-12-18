import { useMemo, useState } from 'react';
import { bytesToBase64Url } from '../../utils/base64';
import { decodeText, formatJson, hexdump } from '../../utils/bytes';
import { cn } from '../../utils/cn';

type View = 'text' | 'json' | 'hex' | 'base64';
const LIMIT = 64 * 1024;

/** Binary-safe: text and JSON appear only when the bytes really are UTF-8. */
export function ValueViewer({ value }: { value: Uint8Array }) {
  const { text, json } = useMemo(() => {
    const t = decodeText(value);
    return { text: t, json: t === null ? null : formatJson(t) };
  }, [value]);
  const views: View[] = [...(json !== null ? (['json'] as const) : []), ...(text !== null ? (['text'] as const) : []), 'hex', 'base64'];
  const [chosen, setChosen] = useState<View | null>(null);
  const view = chosen && views.includes(chosen) ? chosen : (views[0] as View);

  const shown = value.length > LIMIT ? value.subarray(0, LIMIT) : value;
  const body =
    view === 'json' ? (json as string).slice(0, LIMIT)
    : view === 'text' ? (text as string).slice(0, LIMIT)
    : view === 'hex' ? hexdump(shown, LIMIT)
    : bytesToBase64Url(shown);

  return (
    <div>
      <div role="tablist" aria-label="Value encoding" className="mb-2 inline-flex rounded border border-line-strong">
        {views.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={v === view}
            onClick={() => setChosen(v)}
            className={cn('h-7 px-2.5 text-xs first:rounded-l last:rounded-r', v === view ? 'bg-raised text-fg' : 'text-fg-muted hover:text-fg')}
          >
            {v === 'json' ? 'JSON' : v === 'hex' ? 'Hex' : v === 'base64' ? 'Base64' : 'Text'}
          </button>
        ))}
      </div>
      {text === null ? <p className="mb-1 text-xs text-fg-dim">Not valid UTF-8 text, so it is shown as bytes.</p> : null}
      <pre tabIndex={0} className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded border border-line bg-canvas p-2 font-mono text-xs leading-relaxed text-fg" aria-label="Value contents">
        {body || <span className="text-fg-dim">(empty value)</span>}
      </pre>
      {value.length > LIMIT ? <p className="mt-1 text-xs text-warn">Showing the first 64 KiB of {value.length.toLocaleString('en-US')} bytes.</p> : null}
    </div>
  );
}
