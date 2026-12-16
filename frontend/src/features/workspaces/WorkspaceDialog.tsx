import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { Change, Workspace } from "../../services/workspaces";

export type DialogAction =
  | { kind: "create" }
  | { kind: "rename" | "delete"; workspace: Workspace };

type Props = {
  action: DialogAction;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (change: Change) => Promise<boolean>;
};

export function WorkspaceDialog({ action, busy, error, onClose, onSubmit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(action.kind === "rename" ? action.workspace.name : "");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const title = { create: "New workspace", rename: "Rename workspace", delete: "Delete workspace" }[action.kind];
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const change: Change = action.kind === "create" ? { kind: "create", name } :
      action.kind === "rename" ? { kind: "rename", id: action.workspace.id, name } :
        { kind: "delete", id: action.workspace.id };
    if (await onSubmit(change)) onClose();
  }

  return (
    <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <form onSubmit={submit}>
        <div className="flex items-center justify-between gap-4">
          <h2 id="dialog-title">{title}</h2>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={18} /></button>
        </div>
        {action.kind === "delete"
          ? <p className="dialog-copy">Delete <strong>{action.workspace.name}</strong> from this device? This cannot be undone.</p>
          : <label className="dialog-field">Workspace name<input required autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Billing API" disabled={busy} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" autoFocus={action.kind === "delete"} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={action.kind === "delete" ? "button danger" : "button primary"} disabled={busy}>
            {action.kind === "rename" ? "Save name" : action.kind === "create" ? "Create workspace" : "Delete workspace"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
