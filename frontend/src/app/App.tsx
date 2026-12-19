import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, ChartNoAxesColumn, ChevronDown, FolderClosed, FolderOpen, History, LayoutGrid, Moon, PanelLeft, Plus, Search, Send, Settings as SettingsIcon, SlidersHorizontal, Sun } from "lucide-react";
import { CommandPalette } from "./CommandPalette";
import { usePreference } from "./usePreference";
import { Analytics } from "../features/analytics/Analytics";
import { HttpWorkspace, type WorkspaceAction } from "../features/http/HttpWorkspace";
import { useHttpSessions } from "../features/http/useHttpSessions";
import { EnvironmentEditor } from "../features/http/EnvironmentEditor";
import { RequestHistory } from "../features/http/RequestHistory";
import { OfflineGuide } from "../features/guide/OfflineGuide";
import { Settings } from "../features/settings/Settings";
import { WorkspaceDialog, type DialogAction } from "../features/workspaces/WorkspaceDialog";
import { WorkspaceOverview } from "../features/workspaces/WorkspaceOverview";
import { changeWorkspace, errorMessage, loadWorkspaces, type Change, type Snapshot } from "../services/workspaces";
import { listCollections, type Collection } from "../services/collections";
import { CollectionDialog } from "../features/http/CollectionDialogs";
import { clearRestoredDrafts } from "../features/http/requestSessionStorage";

const views = [
  { id: "http", label: "HTTP client", Icon: Send },
  { id: "collections", label: "Collections", Icon: FolderClosed },
  { id: "environments", label: "Environments", Icon: SlidersHorizontal },
  { id: "history", label: "History", Icon: History },
  { id: "analytics", label: "Analytics", Icon: ChartNoAxesColumn },
  { id: "overview", label: "Overview", Icon: LayoutGrid },
  { id: "workspaces", label: "Workspaces", Icon: FolderOpen },
  { id: "guide", label: "Offline guide", Icon: BookOpen },
  { id: "settings", label: "Settings", Icon: SettingsIcon },
] as const;
type View = (typeof views)[number]["id"];

export function App() {
  const [state, setState] = useState<Snapshot>();
  const [view, setView] = useState<View>("http");
  const [palette, setPalette] = useState(false);
  const [indexed, setIndexed] = useState<{ workspaceId: number; items: Collection[] }>();
  const [intent, setIntent] = useState<WorkspaceAction>();
  const [shortcuts, showShortcuts] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [variableQuery, setVariableQuery] = useState("");
  const [restoreDrafts, setRestoreDrafts] = usePreference("restoreDrafts", "off", ["off", "on"] as const);
  const [sidebar, setSidebar] = usePreference("sidebar", "expanded", ["expanded", "compact"] as const);
  const [dialog, setDialog] = useState<DialogAction>();
  const [searchRequest, setSearchRequest] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const http = useHttpSessions(restoreDrafts === "on");
  const activeId = state?.activeWorkspaceId;
  const restore = http.restore;
  useEffect(() => { if (activeId !== undefined) void restore(activeId); }, [activeId, restore]);
  useEffect(() => {
    if (!palette || activeId === undefined) return;
    let current = true;
    listCollections(activeId).then(
      (items) => { if (current) setIndexed({ workspaceId: activeId, items }); },
      () => { if (current) setIndexed(undefined); },
    );
    return () => { current = false; };
  }, [palette, activeId]);

  const load = useCallback(async () => {
    if (operation.current) return;
    operation.current = true;
    setError("");
    try {
      setState(await loadWorkspaces());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      operation.current = false;
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = state?.theme ?? "dark";
  }, [state?.theme]);

  const showDialog = useCallback((action: DialogAction) => {
    setError("");
    setDialog(action);
  }, []);

  const searchGuide = useCallback(() => {
    setView("guide");
    setSearchRequest((last) => last + 1);
  }, []);

  useEffect(() => {
    if (!state || dialog || busy) return;
    function shortcut(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat) return;
      if (document.querySelector("dialog[open]")) return;
      const key = event.key.toLowerCase();
      if (key === "k" && !event.shiftKey) {
        event.preventDefault();
        setIndexed(undefined);
        setPalette(true);
      } else if (key === "n" && event.shiftKey) {
        event.preventDefault();
        showDialog({ kind: "create" });
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [state, dialog, busy, showDialog]);

  async function mutate(change: Change) {
    if (operation.current) return false;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      setState(await changeWorkspace(change));
      if (change.kind === "delete") http.forget(change.id);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
      operation.current = false;
    }
  }

  const active = state?.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId);
  if (!state || !active) {
    const startupError = error || (state && "The database has no active workspace.");
    return (
      <main className="startup">
        <Brand />
        {startupError ? <><p role="alert">{startupError}</p><button className="button" onClick={load}>Retry local storage</button></>
          : <p role="status">Opening local workspace…</p>}
      </main>
    );
  }

  const select = (id: number) => {
    if (id !== state.activeWorkspaceId) void mutate({ kind: "select", id });
  };
  const session = http.session(active.id);
  const dispatch = (action: WorkspaceAction) => {
    setIntent(action);
    setView(action.kind === "import" || action.kind === "overview" || action.kind === "folder" ? "collections" : "http");
  };
  const library = indexed?.workspaceId === active.id && palette ? indexed.items : [];
  const environments = session.environments;

  return (
    <div className="desktop" data-sidebar={sidebar}>
      <header className="toolbar">
        <div className="toolbar-leading">
          <button type="button" className="icon-button" aria-label="Toggle sidebar" title="Toggle sidebar"
            aria-controls="desktop-sidebar" aria-expanded={sidebar === "expanded"}
            onClick={() => setSidebar(sidebar === "expanded" ? "compact" : "expanded")}><PanelLeft size={17} /></button>
          <Brand />
        </div>
        <div className="toolbar-actions">
          <div className="workspace-picker">
            <FolderOpen size={16} /><select aria-label="Active workspace" value={active.id} disabled={busy}
              onChange={(event) => select(Number(event.target.value))}>
              {state.workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select><ChevronDown size={14} />
          </div>
          <button className="button search-button" onClick={() => { setIndexed(undefined); setPalette(true); }} aria-label="Open command palette"
            title="Command palette (Ctrl or Command + K)"><Search size={15} /><span>Search</span><kbd>⌘/Ctrl K</kbd></button>
          <button className="icon-button theme-toggle" type="button" aria-label="Light theme"
            aria-pressed={state.theme === "light"} disabled={busy}
            title={state.theme === "dark" ? "Switch to White Crimson" : "Switch to Black Crimson"}
            onClick={() => void mutate({ kind: "setTheme", theme: state.theme === "dark" ? "light" : "dark" })}>
            {state.theme === "dark" ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
          </button>
          <span className="local-status" title="Application data is stored on this device"><span className="online-dot" /> Local mode</span>
        </div>
      </header>

      <aside className="sidebar" id="desktop-sidebar">
        <nav aria-label="Desktop">
          {[
            { title: "DEVELOP", entries: views.slice(0, 4) },
            { title: "WORKSPACE", entries: views.slice(4, 7) },
            { title: "SUPPORT", entries: views.slice(7) },
          ].map(({ title, entries }) => <div className="navigation-group" key={title}>
            <span className="eyebrow sidebar-caption">{title}</span>
            {entries.map(({ id, label, Icon }) => (
            <button className="nav-button" key={id} aria-current={view === id ? "page" : undefined}
              title={label} onClick={() => {
                if (id === "environments") setVariableQuery("");
                if (id === "history") setHistoryQuery("");
                setView(id);
              }}><Icon size={16} aria-hidden="true" /><span>{label}</span></button>
          ))}</div>)}
        </nav>
        <button className="button sidebar-new" title="New workspace" onClick={() => showDialog({ kind: "create" })} disabled={busy}><Plus size={16} /><span>New workspace</span></button>
      </aside>

      <main className="surface">
        {view !== "http" && <div className="context-strip"><span>{active.name}</span><span aria-hidden="true">/</span><strong>{views.find(({ id }) => id === view)?.label}</strong></div>}
        <div className="main-scroll">
          <div className={view === "http" ? "content content-http" : "content"}>
            {!dialog && error && <p role="alert" className="error">{error}</p>}
            {(view === "http" || view === "collections") && <HttpWorkspace key={active.id}
              workspaceId={active.id} showLibrary={view === "collections"} showEditor={() => setView("http")}
              intent={intent} consume={() => setIntent(undefined)}
              session={session} setDraft={(saved, collection) => http.setDraft(active.id, saved, collection)}
              tabs={http.tabs(active.id)} addTab={(duplicate) => http.addTab(active.id, duplicate)}
              selectTab={(id) => http.selectTab(active.id, id)} closeTab={(id) => http.closeTab(active.id, id)}
              relocate={(request, collection, folder) => http.relocate(active.id, request, collection, folder)}
              update={(patch) => http.update(active.id, patch)} send={() => void http.send(active.id)} cancel={() => http.cancel(active.id)} />}
            {view === "environments" && <section className="section" key={active.id}>
              <div className="section-heading"><div><h1>Environments</h1><p>Manage variable sets for this workspace.</p></div></div>
              <div className="http-card"><EnvironmentEditor environments={session.environments} active={session.activeEnvironment}
                initialQuery={variableQuery} overrides={session.variables} disabled={session.sending}
                onChange={(environments, activeEnvironment) => http.update(active.id, { environments, activeEnvironment })} /></div>
            </section>}
            {view === "history" && <RequestHistory key={`${active.id}:${historyQuery}`} initialQuery={historyQuery}
              items={http.history(active.id)} clear={() => http.clearHistory(active.id)} />}
            {(view === "overview" || view === "workspaces") &&
              <WorkspaceOverview state={state} active={active} busy={busy} openDialog={showDialog} select={select}
                openGuide={() => setView("guide")} manage={view === "workspaces"} />}
            {view === "guide" && <OfflineGuide searchRequest={searchRequest} />}
            {view === "analytics" && <Analytics key={active.id} workspaceId={active.id} workspaceName={active.name} />}
            {view === "settings" && <Settings state={state} busy={busy} setTheme={(theme) => void mutate({ kind: "setTheme", theme })}
              setConcurrency={(limit) => void mutate({ kind: "setConcurrency", limit })}
              shortcuts={() => showShortcuts(true)} restoreDrafts={restoreDrafts === "on"} toggleDrafts={(on) => {
                if (!on) {
                  try { if (!clearRestoredDrafts()) throw new Error(); }
                  catch { setError("Could not remove stored drafts. The preference was not changed."); return; }
                }
                setError("");
                setRestoreDrafts(on ? "on" : "off");
              }} />}
          </div>
        </div>
      </main>

      <footer className="status-bar"><span><span className="online-dot" /> Local storage ready</span>
        {http.persistError && <span role="status">Tabs could not be stored. Save important drafts before closing.</span>}
        <button type="button" onClick={() => showShortcuts(true)}>Shortcuts</button></footer>
      {palette && <CommandPalette close={() => setPalette(false)} commands={[
        { label: "New request", keywords: "create tab HTTP", shortcut: "Ctrl/⌘ ⇧ T", run: () => dispatch({ kind: "new" }) },
        { label: "Duplicate current request", shortcut: "Ctrl/⌘ ⇧ D", run: () => dispatch({ kind: "duplicate" }) },
        { label: "Import collection", run: () => dispatch({ kind: "import" }) },
        { label: "Open console", keywords: "tests logs scripts", run: () => dispatch({ kind: "console" }) },
        { label: "Keyboard shortcuts", keywords: "help keys", run: () => showShortcuts(true) },
        { label: "Clear session history", run: () => { http.clearHistory(active.id); setHistoryQuery(""); setView("history"); } },
        ...views.map(({ id, label }) => ({ label: `Go to ${label}`, run: () => setView(id) })),
        { label: "Search offline guide", keywords: "help docs", run: searchGuide },
        { label: "New workspace", shortcut: "Ctrl/⌘ ⇧ N", run: () => showDialog({ kind: "create" }) },
        { label: "Toggle sidebar", run: () => setSidebar(sidebar === "expanded" ? "compact" : "expanded") },
        { label: "Switch theme", keywords: "light dark appearance", run: () => { void mutate({ kind: "setTheme", theme: state.theme === "dark" ? "light" : "dark" }); } },
        ...library.flatMap(({ id, name, requests, folders }) => [
          { id: `collection:${id}`, label: name, detail: "Collection · Overview and export", run: () => dispatch({ kind: "overview", id }) },
          ...folders.map((folder) => ({ id: `folder:${id}:${folder.join("/")}`, label: folder.at(-1) ?? name,
            detail: `Folder · ${name}/${folder.join("/")}`, run: () => dispatch({ kind: "folder", query: folder.join("/") }) })),
          ...requests.map((request) => ({ id: `request:${request.id}`, label: request.name,
            detail: `${request.method} · ${[name, ...request.folder].join("/")}`,
            keywords: "saved request", run: () => dispatch({ kind: "open", id: request.id }) })),
        ]),
        ...environments.flatMap(({ name, variables }) => [
          { id: `env:${name}`, label: `Use environment ${name}`, detail: "Environment", run: () => {
            if (!session.sending) http.update(active.id, { activeEnvironment: name });
            setVariableQuery(""); setView("environments");
          } },
          ...Object.keys(variables).map((variable) => ({ id: `var:${name}:${variable}`, label: variable, detail: `Variable · ${name}`,
            run: () => { if (!session.sending) http.update(active.id, { activeEnvironment: name }); setVariableQuery(variable); setView("environments"); } })),
        ]),
        ...http.history(active.id).map(({ id, method, label, status }) => ({ id: `history:${id}`, label, detail: `History · ${method} · ${status ?? "No response"}`,
          run: () => { setHistoryQuery(label); setView("history"); } })),
      ]} />}
      {shortcuts && <CollectionDialog title="Keyboard shortcuts" busy={false} onClose={() => showShortcuts(false)}>
        <dl className="http-headers">{[
          ["Search and commands", "Ctrl/⌘ K"], ["Send request", "Ctrl/⌘ Enter"],
          ["Cancel selected request", "Escape"],
          ["Save request", "Ctrl/⌘ S"], ["New request tab", "Ctrl/⌘ Shift T"],
          ["Duplicate request tab", "Ctrl/⌘ Shift D"], ["Next / previous tab", "Ctrl/⌘ Tab / Ctrl/⌘ Shift Tab"],
          ["Script IntelliSense", "Ctrl Space"], ["New workspace", "Ctrl/⌘ Shift N"],
        ].map(([name, keys]) => <div key={name}><dt>{name}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
        <button type="button" className="button" autoFocus onClick={() => showShortcuts(false)}>Close</button>
      </CollectionDialog>}
      {dialog && <WorkspaceDialog action={dialog} busy={busy} error={error} onSubmit={mutate}
        onClose={() => { setDialog(undefined); setError(""); }} />}
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <svg width="24" height="24" viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="22" fill="var(--brand-bg)" />
        <path d="M26 86V43l19 19 19-19v43M64 43l19 19 19-19v43" fill="none" stroke="var(--brand-ink)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <strong>mardChapar</strong>
    </div>
  );
}
