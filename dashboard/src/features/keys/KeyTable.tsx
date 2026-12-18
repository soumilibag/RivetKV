import type { KvPair } from '../../types/api';
import { bytesToBase64Url } from '../../utils/base64';
import { bytesEqual, decodeText, previewBytes, toHex } from '../../utils/bytes';
import { cn } from '../../utils/cn';
import { formatBytes } from '../../utils/format';

export function KeyTable({ items, selected, onSelect }: { items: KvPair[]; selected: Uint8Array | null; onSelect: (key: Uint8Array) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-[13px]">
        <caption className="sr-only">Keys in the current range</caption>
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className="px-3 py-1.5 text-left text-xs font-normal text-fg-muted">Key</th>
            <th scope="col" className="px-3 py-1.5 text-left text-xs font-normal text-fg-muted">Value</th>
            <th scope="col" className="px-3 py-1.5 text-right text-xs font-normal text-fg-muted">Size</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((item) => {
            const isSelected = selected !== null && bytesEqual(selected, item.key);
            const text = decodeText(item.key);
            return (
              <tr key={bytesToBase64Url(item.key)} onClick={() => onSelect(item.key)} aria-selected={isSelected} className={cn('cursor-pointer hover:bg-raised/60', isSelected && 'bg-raised')}>
                <th scope="row" className="max-w-64 px-3 py-1.5 text-left font-normal">
                  <button type="button" onClick={(e) => { e.stopPropagation(); onSelect(item.key); }} className="block max-w-full truncate text-left font-mono text-fg hover:text-rivet-strong" title={text ?? toHex(item.key)}>
                    {text ?? <span className="text-fg-muted">0x{toHex(item.key, '')}</span>}
                  </button>
                </th>
                <td className="max-w-md truncate px-3 py-1.5 font-mono text-xs text-fg-muted">{previewBytes(item.value) || <span className="text-fg-dim">(empty)</span>}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs tabular-nums text-fg-muted">{formatBytes(item.value.length)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
