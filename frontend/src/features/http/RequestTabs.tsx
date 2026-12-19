import { CopyPlus, LoaderCircle, Plus, X } from "lucide-react";
import { hasDraftEdits, type RequestTab } from "./useHttpSessions";

export function RequestTabs({ tabs, active, disabled, canAdd, select, add, close }: {
  tabs: RequestTab[]; active: number; disabled: boolean; canAdd: boolean;
  select: (id: number) => void; add: (duplicate: boolean) => void; close: (tab: RequestTab) => void;
}) {
  return <nav className="request-tabbar" aria-label="Open request tabs">
    <div className="request-tablist">
      {tabs.map((tab) => {
        const label = tab.saved?.name || tab.request.url || "Untitled request";
        return <div className="request-tab-item" key={tab.id} data-active={tab.id === active}>
          <button type="button" aria-current={tab.id === active ? "page" : undefined} title={label}
            disabled={disabled} onClick={() => select(tab.id)}>
            <code>{tab.request.method || "HTTP"}</code><span>{label}</span>
            {tab.sending && <LoaderCircle size={13} className="http-execution-spinner" role="img" aria-label={tab.execution?.state === "queued" ? "Request queued" : "Request active"} />}
            {hasDraftEdits(tab) && <i aria-label="Unsaved edits" className="online-dot" />}
          </button>
          <button type="button" className="icon-button" title="Close request tab" disabled={disabled}
            aria-label={`Close tab: ${label}`} onClick={() => close(tab)}><X size={13} /></button>
        </div>;
      })}
    </div>
    <button type="button" className="icon-button" aria-label="Add request tab" title="New tab (Ctrl/Command + Shift + T)"
      disabled={disabled || !canAdd} onClick={() => add(false)}><Plus size={16} /></button>
    <button type="button" className="icon-button" aria-label="Duplicate request tab" title="Duplicate tab (Ctrl/Command + Shift + D)"
      disabled={disabled || !canAdd} onClick={() => add(true)}><CopyPlus size={15} /></button>
  </nav>;
}
