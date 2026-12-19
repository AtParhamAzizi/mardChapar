import { useState } from "react";
import type { Json } from "../../services/http";

export function JsonTree({ value, label = "root", depth = 0 }: { value: Json; label?: string; depth?: number }) {
  const [expanded, setExpanded] = useState(depth === 0);
  const [limit, setLimit] = useState(60);
  if (value === null || typeof value !== "object") return <div className="json-leaf">
    <strong>{label}</strong><code className={typeof value === "string" ? "token-string" : "token-number"}>{JSON.stringify(value)}</code>
  </div>;
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item] as const) : Object.entries(value);
  if (!entries.length || depth >= 32) return <div className="json-leaf"><strong>{label}</strong>
    <code>{entries.length ? "Depth limit" : JSON.stringify(value)}</code></div>;
  return <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)} className="json-node">
    <summary><strong>{label}</strong><span>{Array.isArray(value) ? `Array(${entries.length})` : `Object(${entries.length})`}</span></summary>
    {expanded && <div className="json-children">
      {entries.slice(0, limit).map(([key, item]) => <JsonTree key={key} depth={depth + 1} label={key} value={item} />)}
      {entries.length > limit && <button type="button" className="button" onClick={() => setLimit(limit + 60)}>
        Show {Math.min(60, entries.length - limit)} more
      </button>}
    </div>}
  </details>;
}
