import { CopyPlus, LoaderCircle, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { hasDraftEdits, type RequestTab } from "./useHttpSessions";
import { draftTabLabel } from "./tabOrder";

export function RequestTabs({ tabs, active, disabled, canAdd, select, add, close, reorder }: {
  tabs: RequestTab[]; active: number; disabled: boolean; canAdd: boolean;
  select: (id: number) => void; add: (duplicate: boolean) => void; close: (tab: RequestTab) => void;
  reorder: (id: number, target: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<number>(undefined);
  const [drop, setDrop] = useState<number>();
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return <nav className="request-tabbar" aria-label="Open request tabs">
    <div className="request-tablist" ref={list}>
      {tabs.map((tab, index) => {
        const label = tab.saved?.name || draftTabLabel(tab.request.url);
        return <div className="request-tab-item" key={tab.id} data-active={tab.id === active} data-drop={drop === tab.id || undefined}
          draggable={!disabled && tabs.length > 1}
          onDragStart={(event) => {
            drag.current = tab.id;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", "mardchapar-request-tab");
          }}
          onDragEnd={() => { drag.current = undefined; setDrop(undefined); }}
          onDragOver={(event) => {
            if (disabled || drag.current === undefined || drag.current === tab.id) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDrop(tab.id);
          }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDrop(undefined);
          }}
          onDrop={(event) => {
            if (disabled || drag.current === undefined) return;
            event.preventDefault();
            reorder(drag.current, tab.id);
            drag.current = undefined;
            setDrop(undefined);
          }}>
          <button type="button" aria-current={tab.id === active ? "page" : undefined} title={label}
            aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
            onKeyDown={(event) => {
              if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey ||
                (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
              event.preventDefault();
              const adjacent = tabs[index + (event.key === "ArrowLeft" ? -1 : 1)];
              if (adjacent) reorder(tab.id, adjacent.id);
            }}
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
