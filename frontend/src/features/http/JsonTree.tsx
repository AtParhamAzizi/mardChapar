import { useState } from "react";
import type { Json } from "../../services/http";

type CopyJson = (value: string, kind: "path" | "value") => void;

function CopyActions({ value, path, onCopy }: { value: Json; path: string; onCopy: CopyJson }) {
  return <span className="json-actions">
    <button type="button" className="http-tab" title={path} onClick={() => onCopy(path, "path")}>Copy path</button>
    <button type="button" className="http-tab" onClick={() => onCopy(JSON.stringify(value), "value")}>Copy value</button>
  </span>;
}

export function JsonTree({ value, label = "root", depth = 0, path = "$", onCopy }: {
  value: Json; label?: string; depth?: number; path?: string; onCopy: CopyJson;
}) {
  const [expanded, setExpanded] = useState(depth === 0);
  const [limit, setLimit] = useState(60);
  if (value === null || typeof value !== "object") return <div className="json-leaf">
    <strong>{label}</strong><code className={typeof value === "string" ? "token-string" : "token-number"}>{JSON.stringify(value)}</code>
    <CopyActions value={value} path={path} onCopy={onCopy} />
  </div>;
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item] as const) : Object.entries(value);
  if (!entries.length || depth >= 32) return <div className="json-leaf"><strong>{label}</strong>
    <code>{entries.length ? "Depth limit" : JSON.stringify(value)}</code><CopyActions value={value} path={path} onCopy={onCopy} /></div>;
  return <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)} className="json-node">
    <summary><strong>{label}</strong><span>{Array.isArray(value) ? `Array(${entries.length})` : `Object(${entries.length})`}</span></summary>
    {expanded && <div className="json-children">
      <CopyActions value={value} path={path} onCopy={onCopy} />
      {entries.slice(0, limit).map(([key, item]) => <JsonTree key={key} depth={depth + 1} label={key} value={item}
        onCopy={onCopy} path={path + "[" + (Array.isArray(value) ? key : JSON.stringify(key)) + "]"} />)}
      {entries.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + 60)}>
        Show {Math.min(60, entries.length - limit)} more
      </button>}
    </div>}
  </details>;
}
