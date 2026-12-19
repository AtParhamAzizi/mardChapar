import { useEffect, useRef, useState } from "react";
import { collectionDescription, exportCollection, mutateCollection, type Collection } from "../../services/collections";
import { errorMessage } from "../../services/workspaces";
import { CollectionDialog } from "./CollectionDialogs";

export function CollectionOverview({ workspaceId, collection, onClose }: {
  workspaceId: number; collection: Collection; onClose: () => void;
}) {
  const [description, setDescription] = useState<string>();
  const [initial, setInitial] = useState<string>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [document, setDocument] = useState("");
  const [status, setStatus] = useState("");
  const output = useRef<HTMLTextAreaElement>(null);
  const id = collection.id;
  useEffect(() => {
    let current = true;
    collectionDescription(workspaceId, id).then(
      (value) => { if (current) { setDescription(value); setInitial(value); } },
      (cause) => { if (current) setError(errorMessage(cause)); },
    );
    return () => { current = false; };
  }, [workspaceId, id]);

  async function run(operation: () => Promise<void>) {
    setWorking(true);
    setError("");
    setStatus("");
    try { await operation(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setWorking(false); }
  }

  return <CollectionDialog title={`Overview: ${collection.name}`} busy={working} onClose={onClose}>
    <div className="http-editor">
      <p className="dialog-copy">{collection.requests.length} saved {collection.requests.length === 1 ? "request" : "requests"}</p>
      {description !== undefined && <form className="http-editor" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await mutateCollection(workspaceId, { kind: "describe", id, description });
          setInitial(description);
          setDocument("");
          setStatus("Description saved.");
        });
      }}>
        <label className="http-label">Collection description
          <textarea className="http-input" rows={4} value={description} maxLength={4096} disabled={working}
            onChange={(event) => setDescription(event.target.value)} />
        </label>
        <button className="button self-start" disabled={working || description === initial}>Save description</button>
      </form>}
      <p className="http-hint">Shared JSON includes saved requests and scripts. Review it before sharing.</p>
      <button className="button self-start" type="button" disabled={working || description !== initial}
        onClick={() => void run(async () => setDocument(await exportCollection(workspaceId, id)))}>
        Prepare collection JSON
      </button>
      {document && <div className="http-editor">
        <label className="http-label">Shared collection JSON
          <textarea className="http-input" rows={5} ref={output} readOnly value={document} spellCheck={false} />
        </label>
        <button className="button self-start" type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(document);
            setStatus("Collection JSON copied.");
          } catch {
            output.current?.focus();
            output.current?.select();
            setStatus("Use your system shortcut to copy the selected JSON.");
          }
        }}>Copy JSON</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      {status && <p className="http-hint" role="status">{status}</p>}
      <button type="button" className="button self-end" disabled={working} onClick={onClose}>Close</button>
    </div>
  </CollectionDialog>;
}

export function ImportCollectionDialog({ busy, error, onClose, onImport }: {
  busy: boolean; error: string; onClose: () => void; onImport: (name: string, document: string) => void;
}) {
  const [document, setDocument] = useState("");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<string[]>();
  const [reviewError, setReviewError] = useState("");

  function review() {
    setReviewError("");
    if (new TextEncoder().encode(document).length > 1024 * 1024) {
      setReviewError("Collection JSON supports up to 1 MiB.");
      return;
    }
    try {
      const parsed = JSON.parse(document);
      if (!["mardchapar-collection-v1", "mardchapar-collection-v2"].includes(parsed?.format) || typeof parsed.name !== "string" ||
          typeof parsed.description !== "string" || !Array.isArray(parsed.requests) || parsed.requests.length > 100 ||
          parsed.requests.some((item: unknown) => !item || typeof item !== "object" || !("name" in item) || typeof item.name !== "string")) {
        throw new Error();
      }
      setName(parsed.name);
      setPreview(parsed.requests.map(({ name }: { name: string }) => name));
    } catch {
      setReviewError("Paste mardChapar collection JSON with up to 100 requests.");
    }
  }

  return <CollectionDialog title="Import collection" busy={busy} onClose={onClose}>
    <form className="http-editor" onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      if (preview) onImport(name.trim(), document);
      else review();
    }}>
      {preview ? <>
        <label className="http-label">Imported collection name
          <input className="http-input" required maxLength={80} value={name} disabled={busy}
            onChange={(event) => setName(event.target.value)} />
        </label>
        <p className="dialog-copy">This creates a new collection with {preview.length} saved {preview.length === 1 ? "request" : "requests"}. Review imported scripts before sending a request.</p>
        <ul className="http-variables">{preview.map((request, index) => <li key={index}>{request}</li>)}</ul>
      </> : <label className="http-label">Shared collection JSON
        <textarea className="http-input" autoFocus required rows={6} maxLength={1024 * 1024} value={document} spellCheck={false}
          onChange={(event) => setDocument(event.target.value)} />
      </label>}
      {(reviewError || (preview && error)) && <p className="error" role="alert">{reviewError || error}</p>}
      <div className="http-workbench-actions justify-end">
        <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>
        {preview && <button type="button" className="button" disabled={busy} onClick={() => setPreview(undefined)}>Back</button>}
        <button className="button primary" disabled={busy || (!!preview && !name.trim())}>{preview ? "Import collection" : "Review JSON"}</button>
      </div>
    </form>
  </CollectionDialog>;
}
