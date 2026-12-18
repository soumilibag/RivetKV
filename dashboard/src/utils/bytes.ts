import { utf8 } from './base64';

const strict = new TextDecoder('utf-8', { fatal: true });
// Control characters other than tab, line feed and carriage return mean "binary".
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** Decodes as UTF-8 text, or null when the bytes are binary or invalid UTF-8. */
export function decodeText(bytes: Uint8Array): string | null {
  try {
    const text = strict.decode(bytes);
    return CONTROL.test(text) ? null : text;
  } catch {
    return null;
  }
}

export function toHex(bytes: Uint8Array, separator = ' '): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(separator);
}

/** Accepts "de ad be ef", "0xdeadbeef", "de:ad" and similar. Returns null if malformed. */
export function parseHex(text: string): Uint8Array<ArrayBuffer> | null {
  const clean = text.replace(/0x/gi, '').replace(/[\s:,-]/g, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export type ByteFormat = 'text' | 'hex';

export type ParsedBytes = { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; error: string };

export function parseBytes(text: string, format: ByteFormat): ParsedBytes {
  if (format === 'text') return { ok: true, bytes: utf8(text) };
  const bytes = parseHex(text);
  return bytes ? { ok: true, bytes } : { ok: false, error: 'Hex input needs an even number of digits 0-9 and a-f' };
}

/** Single-line preview for tables. */
export function previewBytes(bytes: Uint8Array, max = 80): string {
  const text = decodeText(bytes);
  if (text !== null) {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max)}\u2026` : flat;
  }
  const shown = toHex(bytes.subarray(0, Math.floor(max / 3)));
  return bytes.length > Math.floor(max / 3) ? `${shown} \u2026` : shown;
}

/** Classic offset, hex and ASCII dump, limited to `maxBytes`. */
export function hexdump(bytes: Uint8Array, maxBytes = 65536): string {
  const lines: string[] = [];
  const end = Math.min(bytes.length, maxBytes);
  for (let offset = 0; offset < end; offset += 16) {
    const row = bytes.subarray(offset, Math.min(offset + 16, end));
    const hex = Array.from(row, (b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const ascii = Array.from(row, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex}  ${ascii}`);
  }
  return lines.join('\n');
}

/** Pretty JSON for objects and arrays only; null for anything else. */
export function formatJson(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

/** Exclusive upper bound for a prefix scan; undefined when the prefix is all 0xff. */
export function prefixEnd(prefix: Uint8Array): Uint8Array | undefined {
  const end = Array.from(prefix);
  while (end.length > 0 && end[end.length - 1] === 0xff) end.pop();
  if (end.length === 0) return undefined;
  end[end.length - 1] = (end[end.length - 1] as number) + 1;
  return Uint8Array.from(end);
}

/** Matches what Go's time.ParseDuration accepts for non-negative values. */
export function isGoDuration(text: string): boolean {
  return /^(?:0|(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|\u00b5s|\u03bcs|ms|s|m|h))+)$/.test(text);
}

export const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);
