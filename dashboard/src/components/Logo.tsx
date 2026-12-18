/**
 * RivetKV mark: a rivet driven through three storage plates, with a node at
 * each plate end. Plates use currentColor; the rivet uses the accent.
 */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <path d="M5 16h22M5 22h22M5 28h22" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="5" cy="22" r="1.6" fill="currentColor" />
      <circle cx="27" cy="22" r="1.6" fill="currentColor" />
      <rect x="14.5" y="8" width="3" height="19" fill="var(--color-rivet)" />
      <circle cx="16" cy="8" r="5" fill="var(--color-rivet)" />
      <circle cx="14.4" cy="6.4" r="1.4" fill="#ffd3b3" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <LogoMark className="text-fg-dim" />
      <span className="text-[15px] font-semibold tracking-tight text-fg">
        Rivet<span className="font-mono font-medium text-rivet">KV</span>
      </span>
    </span>
  );
}
