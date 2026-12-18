import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** Modal built on <dialog>: focus trapping, Escape and inert background are native. */
export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="dialog-title"
      className={`m-auto w-[calc(100%-2rem)] ${wide ? 'max-w-2xl' : 'max-w-md'} rounded border border-line-strong bg-surface p-0 text-fg backdrop:bg-black/65`}
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 id="dialog-title" className="text-sm font-medium">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close dialog" className="inline-flex size-7 items-center justify-center rounded text-fg-muted hover:bg-raised hover:text-fg">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="p-4">{children}</div>
    </dialog>
  );
}
