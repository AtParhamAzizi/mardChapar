import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, ChartNoAxesColumn, ChevronDown, FolderClosed, FolderOpen, LayoutGrid, Moon, Plus, Search, Send, Settings as SettingsIcon, Sun } from "lucide-react";
import { Analytics } from "../features/analytics/Analytics";
import { HttpWorkspace } from "../features/http/HttpWorkspace";
import { useHttpSessions } from "../features/http/useHttpSessions";
import { OfflineGuide } from "../features/guide/OfflineGuide";
import { Settings } from "../features/settings/Settings";
import { WorkspaceDialog, type DialogAction } from "../features/workspaces/WorkspaceDialog";
import { WorkspaceOverview } from "../features/workspaces/WorkspaceOverview";
import { changeWorkspace, errorMessage, loadWorkspaces, type Change, type Snapshot } from "../services/workspaces";

const views = [
  { id: "http", label: "HTTP client", Icon: Send },
  { id: "collections", label: "Collections", Icon: FolderClosed },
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
  const [dialog, setDialog] = useState<DialogAction>();
  const [searchRequest, setSearchRequest] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const http = useHttpSessions();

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
        searchGuide();
      } else if (key === "n" && event.shiftKey) {
        event.preventDefault();
        showDialog({ kind: "create" });
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [state, dialog, busy, searchGuide, showDialog]);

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

  return (
    <div className="desktop">
      <header className="toolbar">
        <Brand />
        <div className="toolbar-actions">
          <div className="workspace-picker">
            <FolderOpen size={16} /><select aria-label="Active workspace" value={active.id} disabled={busy}
              onChange={(event) => select(Number(event.target.value))}>
              {state.workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select><ChevronDown size={14} />
          </div>
          <button className="button search-button" onClick={searchGuide} aria-label="Open guide search"><Search size={16} /><span>Search guide</span></button>
          <button className="icon-button theme-toggle" type="button" aria-label="Light theme"
            aria-pressed={state.theme === "light"} disabled={busy}
            title={state.theme === "dark" ? "Switch to White Crimson" : "Switch to Black Crimson"}
            onClick={() => void mutate({ kind: "setTheme", theme: state.theme === "dark" ? "light" : "dark" })}>
            {state.theme === "dark" ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
          </button>
          <span className="local-status" title="Application data is stored on this device"><span className="online-dot" /> Local mode</span>
        </div>
      </header>

      <aside className="sidebar">
        <span className="eyebrow sidebar-caption">WORKSPACE</span>
        <nav aria-label="Desktop">
          {views.map(({ id, label, Icon }) => (
            <button className="nav-button" key={id} aria-current={view === id ? "page" : undefined}
              onClick={() => setView(id)}><Icon size={17} /><span>{label}</span></button>
          ))}
        </nav>
        <button className="button sidebar-new" onClick={() => showDialog({ kind: "create" })} disabled={busy}><Plus size={16} /> New workspace</button>
      </aside>

      <main className="surface">
        <div className="context-strip"><span>Workspace</span><span aria-hidden="true">/</span><strong>{views.find(({ id }) => id === view)?.label}</strong></div>
        <div className="main-scroll">
          <div className={view === "http" ? "content content-http" : "content"}>
            {!dialog && error && <p role="alert" className="error">{error}</p>}
            {(view === "http" || view === "collections") && <HttpWorkspace key={active.id}
              workspaceId={active.id} showLibrary={view === "collections"} showEditor={() => setView("http")}
              session={http.session(active.id)} setDraft={(saved) => http.setDraft(active.id, saved)}
              update={(patch) => http.update(active.id, patch)} send={() => void http.send(active.id)} />}
            {(view === "overview" || view === "workspaces") &&
              <WorkspaceOverview state={state} active={active} busy={busy} openDialog={showDialog} select={select}
                openGuide={() => setView("guide")} manage={view === "workspaces"} />}
            {view === "guide" && <OfflineGuide searchRequest={searchRequest} />}
            {view === "analytics" && <Analytics key={active.id} workspaceId={active.id} workspaceName={active.name} />}
            {view === "settings" && <Settings state={state} busy={busy} setTheme={(theme) => void mutate({ kind: "setTheme", theme })} />}
          </div>
        </div>
      </main>

      <footer className="status-bar"><span><span className="online-dot" /> Local storage ready</span><span>mardChapar</span></footer>
      {dialog && <WorkspaceDialog action={dialog} busy={busy} error={error} onSubmit={mutate}
        onClose={() => { setDialog(undefined); setError(""); }} />}
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <svg width="29" height="29" viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="27" fill="var(--brand-bg)" />
        <path d="M26 86V43l19 19 19-19v43M64 43l19 19 19-19v43" fill="none" stroke="var(--brand-ink)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <strong>mardChapar</strong>
    </div>
  );
}
