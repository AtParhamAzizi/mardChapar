import { ArrowUpRight, FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import type { Snapshot, Workspace } from "../../services/workspaces";
import type { DialogAction } from "./WorkspaceDialog";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function WorkspaceOverview({ state, active, busy, openDialog, select, openGuide, manage }: {
  state: Snapshot;
  active: Workspace;
  busy: boolean;
  openDialog: (action: DialogAction) => void;
  select: (id: number) => void;
  openGuide: () => void;
  manage: boolean;
}) {
  return (
    <>
      {!manage && (
        <section className="hero">
          <span className="eyebrow"><span className="online-dot" /> LOCAL WORKSPACE</span>
          <h1>{active.name}</h1>
          <p>Your APIs. Your Workspace. No Internet Required.</p>
          <button className="button" onClick={openGuide}>Read the offline guide <ArrowUpRight size={16} /></button>
        </section>
      )}
      <section className="section" aria-labelledby="workspaces-heading">
        <div className="section-heading">
          <div>
            {manage ? <h1 id="workspaces-heading">Workspaces</h1> : <h2 id="workspaces-heading">Workspaces</h2>}
            <p>Organize your projects in separate spaces on this device.</p>
          </div>
          <button className="button primary" onClick={() => openDialog({ kind: "create" })} disabled={busy}><Plus size={16} /> New workspace</button>
        </div>
        <ul className="workspace-list">
          {state.workspaces.map((workspace) => {
            const current = workspace.id === state.activeWorkspaceId;
            return (
              <li key={workspace.id}>
                <button className="workspace-select" aria-current={current ? "true" : undefined}
                  onClick={() => select(workspace.id)} disabled={busy}>
                  <span className="folder-mark"><FolderOpen size={17} /></span>
                  <span className="min-w-0"><strong>{workspace.name}</strong><small>Created {dateFormat.format(new Date(workspace.createdAt))}</small></span>
                  {current && <span className="tiny-tag">ACTIVE</span>}
                </button>
                <button className="icon-button" title="Rename" aria-label={`Rename ${workspace.name}`} disabled={busy}
                  onClick={() => openDialog({ kind: "rename", workspace })}><Pencil size={16} /></button>
                <button className="icon-button" title={state.workspaces.length === 1 ? "Keep at least one workspace" : "Delete"}
                  aria-label={`Delete ${workspace.name}`} disabled={busy || state.workspaces.length === 1}
                  onClick={() => openDialog({ kind: "delete", workspace })}><Trash2 size={16} /></button>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
