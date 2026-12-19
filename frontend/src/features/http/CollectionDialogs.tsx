import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { existingTarget, type Collection, type RequestLocation, type SavedRequest, type SaveRequest } from "../../services/collections";

export function CollectionDialog({ title, busy, onClose, children, className }: {
  title: string; busy: boolean; onClose: () => void; children: ReactNode; className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} className={className} aria-labelledby={label} onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <h2 id={label}>{title}</h2>
      {children}
    </dialog>
  );
}

export function CollectionNameDialog({ initialName, folder, busy, error, onClose, onSubmit }: {
  initialName?: string; folder?: boolean; busy: boolean; error: string; onClose: () => void; onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initialName ?? "");
  const title = folder ? "New folder" : initialName === undefined ? "New collection" : "Rename collection";
  return (
    <CollectionDialog title={title} busy={busy} onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!busy && name.trim()) onSubmit(name.trim());
      }}>
        <label className="dialog-field">{folder ? "Folder name" : "Collection name"}
          <input name={folder ? "folder-name" : "collection-name"} autoFocus required maxLength={80} disabled={busy} value={name}
            onChange={(event) => setName(event.target.value)} />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="button primary" disabled={busy || !name.trim()}>
            {busy ? "Saving…" : folder ? "Create folder" : initialName === undefined ? "Create collection" : "Save name"}
          </button>
        </div>
      </form>
    </CollectionDialog>
  );
}

export function SaveRequestDialog({ collections, saved, preferredCollection, busy, error, onClose, onSubmit }: {
  collections: Collection[] | undefined;
  saved: SavedRequest | undefined;
  preferredCollection?: RequestLocation;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (name: string, target: SaveRequest["target"]) => void;
}) {
  const [name, setName] = useState(saved?.name ?? "");
  const [collection, setCollection] = useState(String(saved?.collectionId ?? preferredCollection?.id ?? ""));
  const [folder, setFolder] = useState((saved?.folder ?? preferredCollection?.path ?? []).join("/"));
  const [newCollection, setNewCollection] = useState("");
  const destination = collection || String(collections?.[0]?.id ?? "new");
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !collections) return;
    onSubmit(name, destination === "new" ? { kind: "new", name: newCollection } : existingTarget({
      id: Number(destination), path: folder ? folder.split("/") : undefined,
    }));
  }
  return (
    <CollectionDialog title="Save request" busy={busy} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="dialog-field">Request name
          <input name="request-name" autoFocus required maxLength={80} disabled={busy} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="dialog-field">Collection
          <select className="http-input" aria-label="Collection" disabled={busy || !collections} value={destination}
            onChange={(event) => { setCollection(event.target.value); setFolder(""); }}>
            {collections?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            <option value="new">New collection</option>
          </select>
        </label>
        <FolderSelect folders={collections?.find(({ id }) => String(id) === destination)?.folders}
          value={folder} disabled={busy} onChange={setFolder} />
        {collections && destination === "new" && <label className="dialog-field">Collection name
          <input name="collection-name" required maxLength={80} disabled={busy} value={newCollection} onChange={(event) => setNewCollection(event.target.value)} />
        </label>}
        <p className="dialog-copy http-hint">Saves the request and scripts on this device. Use variables for secrets rather than including them in the template.</p>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="button primary" disabled={busy || !collections}>{busy ? "Saving…" : "Save request"}</button>
        </div>
      </form>
    </CollectionDialog>
  );
}

export function FolderSelect({ folders, value, disabled, onChange }: {
  folders?: string[][]; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  if (!folders?.length) return null;
  return <label className="dialog-field">Folder
    <select className="http-input" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      <option value="">Collection root</option>
      {folders.map((folder) => <option key={folder.join("/")} value={folder.join("/")}>{folder.join(" / ")}</option>)}
    </select>
  </label>;
}
