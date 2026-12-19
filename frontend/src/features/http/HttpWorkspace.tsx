import { Folder, Pencil, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { existingTarget, listCollections, loadRequest, mutateCollection, saveRequest, type Collection, type CollectionChange, type RequestLocation, type SavedRequest, type SaveRequest } from "../../services/collections";
import { errorMessage } from "../../services/workspaces";
import { CollectionDialog, CollectionNameDialog, FolderSelect, SaveRequestDialog } from "./CollectionDialogs";
import { CollectionOverview, ImportCollectionDialog } from "./CollectionOverview";
import { HttpWorkbench } from "./HttpWorkbench";
import { hasDraftEdits, maxRequestTabs, type HttpSession, type RequestTab } from "./useHttpSessions";
import { RequestTabs } from "./RequestTabs";
import { canCancelWithEscape } from "./requestExecution";
import { usePreference } from "../../app/usePreference";
import type { RequestTool } from "./RequestTools";

export type WorkspaceAction = { kind: "new" | "duplicate" | "import" | "console" } |
  { kind: "open" | "overview"; id: number } | { kind: "folder"; query: string };
type CollectionEditor = "new" | Pick<Collection, "id" | "name"> | { id: number; parent: string[] };

export function HttpWorkspace({ workspaceId, showLibrary, showEditor, session, update, send, cancel, setDraft, intent, consume,
  tabs, addTab, selectTab, closeTab, reorderTab, relocate }: {
  workspaceId: number; showLibrary: boolean; showEditor: () => void;
  session: HttpSession; update: (patch: Partial<HttpSession>) => void;
  send: () => void; cancel: () => void; setDraft: (saved?: SavedRequest, preferredCollection?: RequestLocation) => void;
  intent?: WorkspaceAction; consume: () => void;
  tabs: RequestTab[];
  addTab: (duplicate: boolean) => void;
  selectTab: (id: number) => void;
  reorderTab: (id: number, target: number) => void;
  closeTab: (id: number) => void;
  relocate: (request: number, collection: number, folder: string[]) => void;
}) {
  const [collections, setCollections] = useState<Collection[]>();
  const [libraryError, setLibraryError] = useState("");
  const [actionError, setActionError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editingCollection, setEditingCollection] = useState<CollectionEditor>();
  const [overview, setOverview] = useState<Collection>();
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [focusUrl, setFocusUrl] = useState(false);
  const [requestTool, setRequestTool] = useState<RequestTool>("Variables");
  const [toolsVisibility, setToolsVisibility] = usePreference("requestToolsVisibility", "shown", ["shown", "hidden"] as const);
  function openTool(tool: RequestTool) {
    setRequestTool(tool);
    setToolsVisibility("shown");
  }
  const [requestActions, setRequestActions] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [closingId, setClosing] = useState<number>();
  const closing = tabs.find(({ id }) => id === closingId);
  const [query, setQuery] = useState("");
  const [moving, setMoving] = useState<{ id: number; source: number; name: string; folder: string[] }>();
  const [destination, setDestination] = useState("");
  const [destinationFolder, setDestinationFolder] = useState("");
  const [dropTarget, setDropTarget] = useState<string>();
  const pending = useRef(false);
  const active = useRef(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const needsLibrary = showLibrary || saving || intent?.kind === "overview";
  const canAdd = tabs.length < maxRequestTabs;
  const term = query.trim().toLowerCase();
  const visibleCollections = collections?.flatMap((collection) => {
    if (collection.name.toLowerCase().includes(term)) return [collection];
    const requests = collection.requests.filter(({ name, method, folder }) =>
      `${method} ${name} ${folder.join("/")}`.toLowerCase().includes(term));
    const folders = collection.folders.filter((path) => path.join("/").toLowerCase().includes(term) ||
      requests.some(({ folder }) => folder.join("/").startsWith(path.join("/"))));
    const parents = collection.folders.filter((path) => folders.some((folder) =>
      folder.join("/") === path.join("/") || folder.join("/").startsWith(path.join("/") + "/")));
    return requests.length || parents.length ? [{ ...collection, requests, folders: parents }] : [];
  });

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!needsLibrary) return;
    let current = true;
    setLibraryError("");
    listCollections(workspaceId).then(
      (result) => { if (current) setCollections(result); },
      (error) => { if (current) setLibraryError(errorMessage(error)); },
    );
    return () => { current = false; };
  }, [workspaceId, needsLibrary, revision]);

  const lock = async (operation: () => Promise<void>) => {
    if (pending.current) return;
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

  const choose = (action: Extract<WorkspaceAction, { kind: "open" | "overview" }> | { kind: "new" }, collection?: RequestLocation) => {
    if (action.kind === "overview") return;
    const current = action.kind === "open" ? tabs.find((tab) => tab.saved?.id === action.id) : undefined;
    if (current) { selectTab(current.id); showEditor(); return; }
    if (!canAdd && (session.saved || session.output || session.testFile || session.caFile || hasDraftEdits(session))) {
      setActionError("Close a request tab before opening another.");
      return;
    }
    void lock(async () => {
      const saved = action.kind === "open" ? await loadRequest(workspaceId, action.id) : undefined;
      if (!active.current) return;
      setDraft(saved, collection);
      setFocusUrl(!saved);
      setEditorVersion((value) => value + 1);
      showEditor();
    });
  };
  useEffect(() => {
    if (!intent) return;
    if (intent.kind === "overview") {
      if (!collections && !libraryError) return;
      setOverview(collections?.find(({ id }) => id === intent.id));
    } else if (intent.kind === "open") choose(intent);
    else if (intent.kind === "new") choose({ kind: "new" });
    else if (intent.kind === "duplicate" && canAdd) { addTab(true); showEditor(); }
    else if (intent.kind === "import") setImporting(true);
    else if (intent.kind === "console") { showEditor(); openTool("Console Logs"); }
    else if (intent.kind === "folder") setQuery(intent.query);
    consume();
  }, [intent, collections, libraryError]);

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
      setRevision((value) => value + 1);
      setNotice(`Saved ${saved.name} locally.`);
    });
  };

  const editCollection = (collection: CollectionEditor) => {
    setActionError("");
    setEditingCollection(collection);
  };

  const saveCollection = (name: string) => {
    if (!editingCollection) return;
    const change: CollectionChange = editingCollection === "new" ? { kind: "create", name }
      : "parent" in editingCollection ? { kind: "createFolder", id: editingCollection.id, parent: editingCollection.parent, name }
        : { kind: "rename", id: editingCollection.id, name };
    void lock(async () => {
      await mutateCollection(workspaceId, change);
      if (!active.current) return;
      setEditingCollection(undefined);
      setRevision((value) => value + 1);
      setNotice(change.kind === "rename" ? `Renamed collection to ${name}.` : `Created ${name}.`);
    });
  };

  function moveRequest(request: { id: number }, target: RequestLocation) {
    void lock(async () => {
      const source = await loadRequest(workspaceId, request.id);
      if (source.collectionId === target.id && source.folder.join("/") === (target.path ?? []).join("/")) { setMoving(undefined); return; }
      const moved = await saveRequest(workspaceId, { id: source.id, name: source.name, content: source.content, target: existingTarget(target) });
      if (!active.current) return;
      relocate(source.id, moved.collectionId, moved.folder);
      setMoving(undefined);
      setRevision((value) => value + 1);
      setNotice(`Moved ${source.name}.`);
    });
  }
  function requestClose(tab: RequestTab) {
    if (tab.sending || hasDraftEdits(tab)) setClosing(tab.id);
    else closeTab(tab.id);
  }

  function dropEvents(target: RequestLocation) {
    const key = target.id + ":" + (target.path ?? []).join("/");
    return {
      "data-drop": dropTarget === key,
      onDragOver: (event: React.DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("application/x-mardchapar-request") || busy || session.sending) return;
        event.stopPropagation(); event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropTarget(key);
      },
      onDragLeave: (event: React.DragEvent<HTMLElement>) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDropTarget((current) => current === key ? undefined : current);
        }
      },
      onDrop: (event: React.DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("application/x-mardchapar-request") || busy || session.sending) return;
        event.stopPropagation(); event.preventDefault(); setDropTarget(undefined);
        const id = Number(event.dataTransfer.getData("application/x-mardchapar-request"));
        if (collections?.some((collection) => collection.requests.some((item) => item.id === id))) moveRequest({ id }, target);
      },
    };
  }

  function renderRequests(collection: Collection, path: string[] = []) {
    const parent = path.join("/");
    const rows = collection.requests.filter(({ folder }) => folder.join("/") === parent);
    const children = collection.folders.filter((folder) => folder.length === path.length + 1 && folder.slice(0, -1).join("/") === parent);
    const canMove = (collections?.length ?? 0) > 1 || collection.folders.length > 0;
    return <>
      {children.map((folder) => <details className="collection-folder" key={folder.join("/") + ":" + !!term} open={!!term} {...dropEvents({ id: collection.id, path: folder })}>
        <summary><Folder size={14} aria-hidden="true" />{folder.at(-1)}</summary>
        <div className="http-workbench-actions">
          <button type="button" className="button" disabled={busy || session.sending}
            onClick={() => choose({ kind: "new" }, { id: collection.id, path: folder })}>New request here</button>
          {folder.length < 8 && <button type="button" className="button" disabled={busy || session.sending}
            onClick={() => editCollection({ id: collection.id, parent: folder })}>New subfolder</button>}
        </div>
        {renderRequests(collection, folder)}
      </details>)}
      {!!rows.length && <ul>{rows.map((request) => {
        const move = () => {
          setActionError(""); setDestination(String(collection.id)); setDestinationFolder(request.folder.join("/"));
          setMoving({ ...request, source: collection.id });
        };
        return <li key={request.id} className="collection-row">
          <button type="button" className="collection-request" aria-label={`Open ${request.name}`}
            disabled={busy || session.sending} draggable={canMove && !busy && !session.sending}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("application/x-mardchapar-request", String(request.id));
            }}
            onDragEnd={() => setDropTarget(undefined)}
            onContextMenu={(event) => { if (canMove && !busy && !session.sending) { event.preventDefault(); move(); } }}
            onClick={() => choose({ kind: "open", id: request.id })}><code>{request.method}</code><span>{request.name}</span></button>
          {canMove && <button type="button" className="button" aria-label={`Move ${request.name}`} disabled={busy || session.sending}
            onClick={move}>Move</button>}
        </li>;
      })}</ul>}
      {!rows.length && !children.length && <p className="http-hint">{path.length ? "No saved requests here yet." : "No saved requests yet."}</p>}
    </>;
  }

  useEffect(() => {
    if (showLibrary) return;
    const handle = (event: KeyboardEvent) => {
      const dialog = !!document.querySelector("dialog[open]");
      if (canCancelWithEscape(event.key, event.defaultPrevented, dialog || event.isComposing ||
        !!(event.target instanceof Element && event.target.closest('select, [aria-expanded="true"], [role="menu"], [role="listbox"]')))) {
        if (session.sending && session.execution?.state !== "cancelling") {
          event.preventDefault();
          cancel();
        }
        return;
      }
      if (event.defaultPrevented || busy || (!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat || dialog) return;
      const key = event.key.toLowerCase();
      if (key === "enter" && !session.sending && !event.shiftKey && session.request.url.trim()) {
        event.preventDefault();
        document.querySelector<HTMLFormElement>(".http-send")?.requestSubmit();
      } else if (key === "s" && !session.sending && !event.shiftKey && session.request.url.trim()) {
        event.preventDefault();
        if (session.saved) save(session.saved.name, existingTarget({ id: session.saved.collectionId, path: session.saved.folder }));
        else { setActionError(""); setSaving(true); }
      } else if (event.shiftKey && (key === "t" || key === "d") && canAdd) {
        event.preventDefault(); addTab(key === "d");
      } else if (key === "w" && !event.shiftKey) {
        const tab = tabs.find(({ id }) => id === session.id);
        if (tab) { event.preventDefault(); requestClose(tab); }
      } else if (key === "tab" && tabs.length > 1) {
        event.preventDefault();
        const current = tabs.findIndex(({ id }) => id === session.id);
        selectTab(tabs[(current + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [showLibrary, session, busy, canAdd, tabs, addTab, selectTab, cancel]);

  return (
    <>
      {!saving && !editingCollection && !importing && !moving && actionError && <p role="alert" className="error">{actionError}</p>}
      {notice && <div className="workspace-notice"><span role="status">{notice}</span><button type="button" className="button" onClick={() => setNotice("")}>Dismiss</button></div>}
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
                    const { id, name } = collection;
                    return <section className="http-card" key={id} {...dropEvents({ id })}>
                    <div className="http-card-heading">
                      <h2 className="collection-name"><Folder size={17} aria-hidden="true" /><span>{name}</span></h2>
                      <div className="http-workbench-actions">
                      <button className="button" type="button" aria-label={`New request in ${name}`} disabled={busy || session.sending}
                        onClick={() => choose({ kind: "new" }, { id })}><Plus size={14} /> New request</button>
                      <button className="button" type="button" aria-label={`New folder in ${name}`} disabled={busy || session.sending}
                        onClick={() => editCollection({ id, parent: [] })}>New folder</button>
                      <button className="button" type="button" aria-expanded={!!term || !collapsed.has(id)}
                        onClick={() => setCollapsed((previous) => {
                          const next = new Set(previous);
                          if (next.has(id)) next.delete(id); else next.add(id);
                          return next;
                        })} disabled={!!term}>{!term && collapsed.has(id) ? "Expand" : "Collapse"}</button>
                      <button className="button" type="button" aria-label={`Overview for ${name}`}
                        disabled={session.sending || busy} onClick={() => setOverview(collections.find((item) => item.id === id))}>Overview</button>
                      <button className="icon-button" type="button" aria-label={`Rename collection ${name}`}
                        title="Rename collection" disabled={session.sending || busy} onClick={() => editCollection({ id, name })}>
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      </div>
                    </div>
                    {(!!term || !collapsed.has(id)) && renderRequests(collection)}
                  </section>; })}
                </div>}
        </section>
        : <>
          <RequestTabs tabs={tabs} active={session.id} disabled={busy} canAdd={canAdd}
            add={(duplicate) => { setFocusUrl(!duplicate); addTab(duplicate); }}
            select={(id) => { setFocusUrl(false); selectTab(id); }} close={requestClose} reorder={reorderTab} />
          <HttpWorkbench key={`${session.id}:${editorVersion}`} workspaceId={workspaceId} session={session} update={update} send={send} cancel={cancel}
            focusUrl={focusUrl} requestTool={requestTool} showTools={toolsVisibility === "shown"} openTool={openTool}
            toggleTools={() => setToolsVisibility((current) => current === "shown" ? "hidden" : "shown")}
            onActions={() => setRequestActions(true)}
            onSave={() => { setActionError(""); setSaving(true); }} onNew={() => choose({ kind: "new" })} busy={busy} />
        </>}
      {closing && <CollectionDialog title={closing.sending ? "Request is still running" : hasDraftEdits(closing) ? "Close unsaved tab?" : "Close request tab?"} busy={false} onClose={() => setClosing(undefined)}>
        {closing.sending && <p className="dialog-copy">Closing this tab will cancel the current request.</p>}
        {hasDraftEdits(closing) && <p className="dialog-copy">This request has changes that haven’t been saved. Closing will discard them.</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" autoFocus onClick={() => setClosing(undefined)}>Keep tab open</button>
          <button className="button danger" type="button" onClick={() => { closeTab(closing.id); setClosing(undefined); }}>
            {closing.sending ? "Cancel request and close" : hasDraftEdits(closing) ? "Discard tab" : "Close tab"}
          </button>
        </div>
      </CollectionDialog>}
      {moving && <CollectionDialog title={`Move ${moving.name}`} busy={busy} onClose={() => setMoving(undefined)}>
        <form className="http-editor" onSubmit={(event) => { event.preventDefault(); if (destination) moveRequest(moving, {
          id: Number(destination), path: destinationFolder ? destinationFolder.split("/") : undefined,
        }); }}>
          <label className="http-label">Destination collection
            <select className="http-input" value={destination} disabled={busy} required
              onChange={(event) => { setDestination(event.target.value); setDestinationFolder(""); }}>
              <option value="">Choose a collection</option>
              {collections?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <FolderSelect folders={collections?.find(({ id }) => String(id) === destination)?.folders}
            value={destinationFolder} disabled={busy} onChange={setDestinationFolder} />
          {actionError && <p role="alert" className="error">{actionError}</p>}
          <div className="flex justify-end gap-2">
            <button className="button" type="button" disabled={busy} onClick={() => setMoving(undefined)}>Cancel</button>
            <button className="button primary" disabled={busy || !destination}>Move request</button>
          </div>
        </form>
      </CollectionDialog>}
      {requestActions && <CollectionDialog title="Request actions" busy={false} onClose={() => setRequestActions(false)}>
        <div className="http-workbench-actions">
          <button type="button" className="button" autoFocus disabled={!session.request.url} onClick={async () => {
            try { await navigator.clipboard.writeText(session.request.url); setNotice("Request URL copied."); }
            catch { setActionError("Could not access the clipboard."); }
            setRequestActions(false);
          }}>Copy URL</button>
          <button type="button" className="button" disabled={!canAdd} onClick={() => {
            setRequestActions(false); setFocusUrl(false); addTab(true);
          }}>Duplicate request</button>
          <button type="button" className="button" disabled={!session.request.url.trim()} onClick={() => {
            setRequestActions(false); setSaving(true);
          }}>{session.saved ? "Rename or move request" : "Save to collection"}</button>
        </div>
      </CollectionDialog>}
      {saving && <SaveRequestDialog collections={collections} saved={session.saved} preferredCollection={session.preferredCollection} busy={busy}
        error={actionError || libraryError} onClose={() => setSaving(false)} onSubmit={save} />}
      {editingCollection && <CollectionNameDialog initialName={editingCollection !== "new" && "name" in editingCollection ? editingCollection.name : undefined}
        folder={editingCollection !== "new" && "parent" in editingCollection}
        busy={busy} error={actionError} onClose={() => { setEditingCollection(undefined); setActionError(""); }} onSubmit={saveCollection} />}
      {overview && <CollectionOverview workspaceId={workspaceId} collection={overview} onClose={() => setOverview(undefined)} />}
      {importing && <ImportCollectionDialog busy={busy} error={actionError}
        onClose={() => { setImporting(false); setActionError(""); }}
        onImport={(name, document) => void lock(async () => {
          await mutateCollection(workspaceId, { kind: "import", name, document });
          if (!active.current) return;
          setImporting(false);
          setNotice(`Imported ${name}.`);
          setRevision((value) => value + 1);
        })} />}
    </>
  );
}
