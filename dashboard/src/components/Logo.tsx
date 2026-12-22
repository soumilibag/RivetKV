export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="var(--color-rivet)"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M18 1 35 10 18 19 1 10Z M1 15 18 24 35 15V21L18 30 1 21Z"
        transform="translate(0 -1) scale(1 .88)"
      />
      <path d="M1 22 18 31 35 22v5L18 36 1 27Z" />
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
