import { Folder, Pencil, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { listCollections, loadRequest, mutateCollection, saveRequest, type Collection, type CollectionChange, type SavedRequest, type SaveRequest } from "../../services/collections";
import { errorMessage } from "../../services/workspaces";
import { CollectionDialog, CollectionNameDialog, SaveRequestDialog } from "./CollectionDialogs";
import { CollectionOverview, ImportCollectionDialog } from "./CollectionOverview";
import { HttpWorkbench } from "./HttpWorkbench";
import { hasDraftEdits, maxRequestTabs, type HttpSession, type RequestTab } from "./useHttpSessions";
import { RequestTabs } from "./RequestTabs";

type Action = { kind: "new" } | { kind: "open"; id: number };
type CollectionEditor = "new" | Pick<Collection, "id" | "name">;

export function HttpWorkspace({ workspaceId, showLibrary, showEditor, session, update, send, setDraft,
  tabs, addTab, selectTab, closeTab, relocate }: {
  workspaceId: number; showLibrary: boolean; showEditor: () => void;
  session: HttpSession; update: (patch: Partial<HttpSession>) => void;
  send: () => void; setDraft: (saved?: SavedRequest) => void;
  tabs: RequestTab[];
  addTab: (duplicate: boolean) => void;
  selectTab: (id: number) => void;
  closeTab: (id: number) => void;
  relocate: (request: number, collection: number) => void;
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
  const [closing, setClosing] = useState<RequestTab>();
  const [query, setQuery] = useState("");
  const [moving, setMoving] = useState<{ id: number; source: number; name: string }>();
  const [destination, setDestination] = useState("");
  const [dropTarget, setDropTarget] = useState<number>();
  const pending = useRef(false);
  const active = useRef(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const needsLibrary = showLibrary || saving;
  const canAdd = tabs.length < maxRequestTabs;
  const term = query.trim().toLowerCase();
  const visibleCollections = collections?.flatMap((collection) => {
    if (collection.name.toLowerCase().includes(term)) return [collection];
    const requests = collection.requests.filter(({ name, method }) => `${method} ${name}`.toLowerCase().includes(term));
    return requests.length ? [{ ...collection, requests }] : [];
  });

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

  function moveRequest(request: { id: number; source: number }, target: number) {
    if (request.source === target) return;
    void lock(async () => {
      const source = await loadRequest(workspaceId, request.id);
      await saveRequest(workspaceId, { id: source.id, name: source.name, content: source.content, target: { kind: "existing", id: target } });
      if (!active.current) return;
      relocate(source.id, target);
      setMoving(undefined);
      setRevision((value) => value + 1);
    });
  }
  function requestClose(tab: RequestTab) {
    if (hasDraftEdits(tab)) setClosing(tab);
    else closeTab(tab.id);
  }

  useEffect(() => {
    if (showLibrary || session.sending || busy) return;
    const handle = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat || document.querySelector("dialog[open]")) return;
      const key = event.key.toLowerCase();
      if (key === "enter" && !event.shiftKey && session.request.url.trim()) {
        event.preventDefault();
        document.querySelector<HTMLFormElement>(".http-send")?.requestSubmit();
      } else if (key === "s" && !event.shiftKey && session.request.url.trim()) {
        event.preventDefault(); setActionError(""); setSaving(true);
      } else if (event.shiftKey && (key === "t" || key === "d") && canAdd) {
        event.preventDefault(); addTab(key === "d");
      } else if (key === "tab" && tabs.length > 1) {
        event.preventDefault();
        const current = tabs.findIndex(({ id }) => id === session.id);
        selectTab(tabs[(current + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [showLibrary, session, busy, canAdd, tabs, addTab, selectTab]);

  return (
    <>
      {!discard && !saving && !editingCollection && !importing && !moving && actionError && <p role="alert" className="error">{actionError}</p>}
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
          {!!collections?.length && <label className="search-field collection-filter"><Search size={15} aria-hidden="true" />
            <input type="search" aria-label="Filter collections and requests" placeholder="Find a collection or saved request…"
              value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>}
          {libraryError
            ? <div className="http-card"><p role="alert">{libraryError}</p><button className="button self-start" type="button"
              onClick={() => setRevision((value) => value + 1)}>Retry collections</button></div>
            : !collections ? <p role="status">Loading collections…</p>
              : !collections.length ? <p className="http-card">No collections yet. Create a collection or save a request to get started.</p>
                : !visibleCollections?.length ? <p className="http-hint">No collections or requests match your search.</p>
                : <div className="collection-list">
                  {visibleCollections.map((collection) => {
                    const { id, name, requests } = collection;
                    return <section className="http-card" key={id} data-drop={dropTarget === id}
                      onDragOver={(event) => {
                        if (!event.dataTransfer.types.includes("application/x-mardchapar-request") || busy || session.sending) return;
                        event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropTarget(id);
                      }}
                      onDragLeave={(event) => {
                        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(undefined);
                      }}
                      onDrop={(event) => {
                        event.preventDefault(); setDropTarget(undefined);
                        const requestId = Number(event.dataTransfer.getData("application/x-mardchapar-request"));
                        const source = collections.find((item) => item.requests.some((request) => request.id === requestId));
                        if (source) moveRequest({ id: requestId, source: source.id }, id);
                      }}>
                    <div className="http-card-heading">
                      <h2 className="collection-name"><Folder size={17} aria-hidden="true" /><span>{name}</span></h2>
                      <div className="http-workbench-actions">
                      <button className="button" type="button" aria-label={`Overview for ${name}`}
                        disabled={session.sending || busy} onClick={() => setOverview(collections.find((item) => item.id === id))}>Overview</button>
                      <button className="icon-button" type="button" aria-label={`Rename collection ${name}`}
                        title="Rename collection" disabled={session.sending || busy} onClick={() => editCollection({ id, name })}>
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      </div>
                    </div>
                    {requests.length === 0 ? <p className="http-hint">No saved requests yet.</p> : <ul>{requests.map((request) => <li key={request.id} className="collection-row">
                      <button className="collection-request" type="button" aria-label={`Open ${request.name}`}
                        draggable={!session.sending && !busy && collections.length > 1}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("application/x-mardchapar-request", String(request.id));
                        }}
                        onDragEnd={() => setDropTarget(undefined)}
                        onContextMenu={(event) => {
                          if (collections.length < 2 || busy || session.sending) return;
                          event.preventDefault(); setActionError(""); setDestination(""); setMoving({ ...request, source: id });
                        }}
                        disabled={session.sending || busy} onClick={() => choose({ kind: "open", id: request.id })}>
                        <code>{request.method}</code><span>{request.name}</span>
                      </button>
                      {collections.length > 1 && <button className="button" type="button" aria-label={`Move ${request.name}`}
                        disabled={busy || session.sending}
                        onClick={() => { setActionError(""); setDestination(""); setMoving({ ...request, source: id }); }}>Move</button>}
                    </li>)}</ul>}
                  </section>; })}
                </div>}
        </section>
        : <>
          <RequestTabs tabs={tabs} active={session.id} disabled={busy || session.sending} canAdd={canAdd}
            add={addTab} select={selectTab} close={requestClose} />
          <HttpWorkbench key={`${session.id}:${editorVersion}`} workspaceId={workspaceId} session={session} update={update} send={send}
            onSave={() => { setActionError(""); setSaving(true); }} onNew={() => choose({ kind: "new" })} busy={busy} />
        </>}
      {closing && <CollectionDialog title="Close unsaved tab?" busy={false} onClose={() => setClosing(undefined)}>
        <p className="dialog-copy">This request has changes that haven’t been saved.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" autoFocus onClick={() => setClosing(undefined)}>Keep tab</button>
          <button className="button danger" type="button" onClick={() => { closeTab(closing.id); setClosing(undefined); }}>Discard tab</button>
        </div>
      </CollectionDialog>}
      {moving && <CollectionDialog title={`Move ${moving.name}`} busy={busy} onClose={() => setMoving(undefined)}>
        <form className="http-editor" onSubmit={(event) => { event.preventDefault(); if (destination) moveRequest(moving, Number(destination)); }}>
          <label className="http-label">Destination collection
            <select className="http-input" value={destination} disabled={busy} required onChange={(event) => setDestination(event.target.value)}>
              <option value="">Choose a collection</option>
              {collections?.filter(({ id }) => id !== moving.source).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {actionError && <p role="alert" className="error">{actionError}</p>}
          <div className="flex justify-end gap-2">
            <button className="button" type="button" disabled={busy} onClick={() => setMoving(undefined)}>Cancel</button>
            <button className="button primary" disabled={busy || !destination}>Move request</button>
          </div>
        </form>
      </CollectionDialog>}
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
