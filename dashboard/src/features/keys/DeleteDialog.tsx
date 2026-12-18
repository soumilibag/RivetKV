import { useMutation } from '@tanstack/react-query';
import { describeError } from '../../api/http';
import { deleteValue } from '../../api/kv';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { ErrorNotice } from '../../components/ui/States';
import type { NodeEndpoint } from '../../types/api';
import { previewBytes } from '../../utils/bytes';

export function DeleteDialog({ node, keyBytes, onClose, onDeleted }: {
  node: NodeEndpoint;
  keyBytes: Uint8Array;
  onClose: () => void;
  onDeleted: (message: string) => void;
}) {
  const remove = useMutation({
    mutationFn: () => deleteValue(node, keyBytes),
    onSuccess: (requestId) => {
      onDeleted(`Deleted${requestId ? ` (request ${requestId})` : ''}`);
      onClose();
    },
  });
  return (
    <Dialog title="Delete key" onClose={onClose}>
      <p className="text-[13px] text-fg-muted">This writes a tombstone through {node.name}. Reads stop returning the key once the delete commits.</p>
      <p className="mt-2 break-all rounded border border-line bg-canvas px-2 py-1.5 font-mono text-xs text-fg">{previewBytes(keyBytes, 200)}</p>
      {remove.isError ? <div className="mt-3"><ErrorNotice title="Not deleted">{describeError(remove.error)}</ErrorNotice></div> : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose} autoFocus>Cancel</Button>
        <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>{remove.isPending ? 'Deleting' : 'Delete key'}</Button>
      </div>
    </Dialog>
  );
}
