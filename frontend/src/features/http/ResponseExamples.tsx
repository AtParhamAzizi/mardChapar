import { useEffect, useState } from "react";
import { listExamples, mutateExample, type ExampleChange, type ResponseExample } from "../../services/collections";
import type { ResponsePreview } from "../../services/http";
import { errorMessage } from "../../services/workspaces";
import { CollectionDialog } from "./CollectionDialogs";

const maxBodyBytes = 64 * 1024;

export function ResponseExamples({ workspaceId, requestId, response }: {
  workspaceId: number; requestId: number; response?: ResponsePreview;
}) {
  const [examples, setExamples] = useState<ResponseExample[]>();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState<ResponseExample>();
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState(200);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bodyTooLarge = new TextEncoder().encode(body).length > maxBodyBytes;
  const canCapture = response && !response.binary && !response.truncated && response.previewBytes <= maxBodyBytes;

  useEffect(() => {
    let live = true;
    listExamples(workspaceId, requestId).then((items) => {
      if (live) setExamples(items);
    }).catch((cause) => {
      if (live) setError(errorMessage(cause));
    });
    return () => { live = false; };
  }, [workspaceId, requestId]);

  async function change(action: ExampleChange) {
    setBusy(true);
    setError("");
    try {
      setExamples(await mutateExample(workspaceId, requestId, action));
      setEditing(false);
      setDeleting(undefined);
      setBody("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="http-editor">
    {canCapture ? <button type="button" className="button self-start" disabled={!examples || examples.length >= 10}
      onClick={() => { setError(""); setName(""); setBody(response.body); setStatus(response.status); setEditing(true); }}>
      Save response as example
    </button> : <p className="http-hint">Send the saved request without draft edits to capture a complete text response up to 64 KiB.</p>}
    {examples?.length === 0 && <p className="http-hint">No examples saved for this request.</p>}
    {examples?.length === 10 && <p className="http-hint">This request has reached its limit of 10 examples.</p>}
    {error && !editing && !deleting && <p role="alert" className="error">{error}</p>}
    {examples?.map((example) => <details className="http-example" key={example.id}>
      <summary><strong>{example.name}</strong> <span className="http-hint">HTTP {example.status}</span></summary>
      {example.body ? <pre className="http-code http-preview" tabIndex={0}>{example.body}</pre> : <p className="http-hint">Empty body.</p>}
      <button type="button" className="button" aria-label={`Delete example ${example.name}`}
        onClick={() => { setError(""); setDeleting(example); }}>Delete example</button>
    </details>)}
    {editing && <CollectionDialog title="Save response as example" busy={busy} onClose={() => { setEditing(false); setBody(""); setError(""); }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!busy && name.trim() && !bodyTooLarge) void change({ kind: "save", name, status, body });
      }}>
        <p className="dialog-copy">This saves the status and text below on this device. Remove any sensitive data from the body before saving.</p>
        <label className="dialog-field">Example name
          <input name="example-name" required autoFocus maxLength={80} value={name} disabled={busy}
            onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="dialog-field">Example body
          <textarea className="http-input http-code" name="example-body" value={body} disabled={busy}
            onChange={(event) => setBody(event.target.value)} />
        </label>
        {bodyTooLarge && <p className="error" role="alert">Keep the example body within 64 KiB.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="button" disabled={busy} onClick={() => { setEditing(false); setBody(""); setError(""); }}>Cancel</button>
          <button className="button primary" disabled={busy || !name.trim() || bodyTooLarge}>Save example</button>
        </div>
      </form>
    </CollectionDialog>}
    {deleting && <CollectionDialog title="Delete example?" busy={busy} onClose={() => { setDeleting(undefined); setError(""); }}>
      <p className="dialog-copy">Remove {deleting.name} from this saved request.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="button" autoFocus disabled={busy} onClick={() => { setDeleting(undefined); setError(""); }}>Cancel</button>
        <button type="button" className="button danger" disabled={busy} onClick={() => void change({ kind: "delete", id: deleting.id })}>Delete example</button>
      </div>
    </CollectionDialog>}
  </div>;
}
