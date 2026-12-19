import { Folder, Pencil, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { listCollections, loadRequest, mutateCollection, saveRequest, type Collection, type CollectionChange, type SavedRequest, type SaveRequest } from "../../services/collections";
import { errorMessage } from "../../services/workspaces";
import { CollectionDialog, CollectionNameDialog, SaveRequestDialog } from "./CollectionDialogs";
import { CollectionOverview, ImportCollectionDialog } from "./CollectionOverview";
import { HttpWorkbench } from "./HttpWorkbench";
import { hasDraftEdits, type HttpSession } from "./useHttpSessions";

type Action = { kind: "new" } | { kind: "open"; id: number };
type CollectionEditor = "new" | Pick<Collection, "id" | "name">;

export function HttpWorkspace({ workspaceId, showLibrary, showEditor, session, update, send, setDraft }: {
  workspaceId: number; showLibrary: boolean; showEditor: () => void;
  session: HttpSession; update: (patch: Partial<HttpSession>) => void;
  send: () => void; setDraft: (saved?: SavedRequest) => void;
}) {
  const [collections, setCollections] = useState<Collection[]>();
  const [libraryError, setLibraryError] = useState("");
  const [actionError, setActionError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editingCollection, setEditingCollection] = useState<CollectionEditor>();
  const [overview, setOverview] = useState<Collection>();
  const [importing, setImporting] = useState(false);
  const [discard, setDiscard] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const needsLibrary = showLibrary || saving;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!needsLibrary) return;
    let current = true;
    setCollections(undefined);
    setLibraryError("");
    listCollections(workspaceId).then(
      (result) => { if (current) setCollections(result); },
      (error) => { if (current) setLibraryError(errorMessage(error)); },
    );
    return () => { current = false; };
  }, [workspaceId, needsLibrary, revision]);

  const lock = async (operation: () => Promise<void>) => {
    if (pending.current || session.sending) return;
    pending.current = true;
    setBusy(true);
    setActionError("");
    try {
      await operation();
    } catch (error) {
      if (active.current) setActionError(errorMessage(error));
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  };

  const replace = (action: Action) => {
    void lock(async () => {
      const saved = action.kind === "open" ? await loadRequest(workspaceId, action.id) : undefined;
      if (!active.current) return;
      setDraft(saved);
      setEditorVersion((value) => value + 1);
      setDiscard(undefined);
      showEditor();
    });
  };

  const choose = (action: Action) => {
    setActionError("");
    if (hasDraftEdits(session)) setDiscard(action);
    else replace(action);
  };

  const save = (name: string, target: SaveRequest["target"]) => {
    void lock(async () => {
      const { request, before, after } = session;
      const saved = await saveRequest(workspaceId, {
        id: session.saved?.id ?? null,
        name,
        target,
        content: { request, before, after },
      });
      if (!active.current) return;
      update({ saved: { ...saved, content: { request, before, after } } });
      setSaving(false);
    });
  };

  const editCollection = (collection: CollectionEditor) => {
    setActionError("");
    setEditingCollection(collection);
  };

  const saveCollection = (name: string) => {
    if (!editingCollection) return;
    const change: CollectionChange = editingCollection === "new" ? { kind: "create", name }
      : { kind: "rename", id: editingCollection.id, name };
    void lock(async () => {
      await mutateCollection(workspaceId, change);
      if (!active.current) return;
      setEditingCollection(undefined);
      setRevision((value) => value + 1);
    });
  };

  return (
    <>
      {!discard && !saving && !editingCollection && !importing && actionError && <p role="alert" className="error">{actionError}</p>}
      {showLibrary
        ? <section className="section">
          <div className="section-heading"><div><h1>Collections</h1><p>Organize and open saved requests in this workspace.</p></div>
            <div className="http-workbench-actions">
              <button className="button" type="button" disabled={session.sending || busy} onClick={() => editCollection("new")}>
                <Folder size={16} aria-hidden="true" /> New collection
              </button>
              <button className="button" type="button" disabled={session.sending || busy} onClick={() => { setActionError(""); setImporting(true); }}>
                Import collection
              </button>
              <button className="button" type="button" disabled={session.sending || busy} onClick={() => choose({ kind: "new" })}>
                <Plus size={16} aria-hidden="true" /> New request
              </button>
            </div>
          </div>
          {libraryError
            ? <div className="http-card"><p role="alert">{libraryError}</p><button className="button self-start" type="button"
              onClick={() => setRevision((value) => value + 1)}>Retry collections</button></div>
            : !collections ? <p role="status">Loading collections…</p>
              : !collections.length ? <p className="http-card">No collections yet. Create a collection or save a request to get started.</p>
                : <div className="collection-list">
                  {collections.map((collection) => {
                    const { id, name, requests } = collection;
                    return <section className="http-card" key={id}>
                    <div className="http-card-heading">
                      <h2 className="collection-name"><Folder size={17} aria-hidden="true" /><span>{name}</span></h2>
                      <div className="http-workbench-actions">
                      <button className="button" type="button" aria-label={`Overview for ${name}`}
                        disabled={session.sending || busy} onClick={() => setOverview(collection)}>Overview</button>
                      <button className="icon-button" type="button" aria-label={`Rename collection ${name}`}
                        title="Rename collection" disabled={session.sending || busy} onClick={() => editCollection({ id, name })}>
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      </div>
                    </div>
                    {requests.length === 0 ? <p className="http-hint">No saved requests yet.</p> : <ul>{requests.map((request) => <li key={request.id}>
                      <button className="collection-request" type="button" aria-label={`Open ${request.name}`}
                        disabled={session.sending || busy} onClick={() => choose({ kind: "open", id: request.id })}>
                        <code>{request.method}</code><span>{request.name}</span>
                      </button>
                    </li>)}</ul>}
                  </section>; })}
                </div>}
        </section>
        : <HttpWorkbench key={editorVersion} workspaceId={workspaceId} session={session} update={update} send={send}
          onSave={() => { setActionError(""); setSaving(true); }} onNew={() => choose({ kind: "new" })} busy={busy} />}
      {saving && <SaveRequestDialog collections={collections} saved={session.saved} busy={busy}
        error={actionError || libraryError} onClose={() => setSaving(false)} onSubmit={save} />}
      {editingCollection && <CollectionNameDialog initialName={editingCollection === "new" ? undefined : editingCollection.name}
        busy={busy} error={actionError} onClose={() => { setEditingCollection(undefined); setActionError(""); }} onSubmit={saveCollection} />}
      {overview && <CollectionOverview workspaceId={workspaceId} collection={overview} onClose={() => setOverview(undefined)} />}
      {importing && <ImportCollectionDialog busy={busy} error={actionError}
        onClose={() => { setImporting(false); setActionError(""); }}
        onImport={(name, document) => void lock(async () => {
          await mutateCollection(workspaceId, { kind: "import", name, document });
          if (!active.current) return;
          setImporting(false);
          setRevision((value) => value + 1);
        })} />}
      {discard && <CollectionDialog title="Discard unsaved edits?" busy={busy} onClose={() => setDiscard(undefined)}>
        <p className="dialog-copy">The current request has edits that haven’t been saved.</p>
        {actionError && <p className="error" role="alert">{actionError}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" autoFocus disabled={busy} onClick={() => setDiscard(undefined)}>Keep editing</button>
          <button className="button danger" type="button" disabled={busy} onClick={() => replace(discard)}>Discard edits</button>
        </div>
      </CollectionDialog>}
    </>
  );
}
