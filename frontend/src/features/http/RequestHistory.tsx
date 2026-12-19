import { Search } from "lucide-react";
import { useState } from "react";
import type { HistoryItem } from "./useHttpSessions";

export function RequestHistory({ items, clear, initialQuery = "" }: { items: HistoryItem[]; clear: () => void; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const result = ({ status, outcome }: HistoryItem) => status ?? (outcome === "cancelled" ? "Cancelled" : outcome === "timedOut" ? "Timed out" : "No response");
  const matches = items.filter((item) =>
    `${item.method} ${item.label} ${result(item)}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="section">
    <div className="section-heading">
      <div><h1>History</h1><p>Up to 100 attempts from this workspace session. URLs and payloads are omitted.</p></div>
      <button type="button" className="button" disabled={!items.length} onClick={clear}>Clear session history</button>
    </div>
    <label className="search-field collection-filter"><Search size={15} aria-hidden="true" />
      <input type="search" aria-label="Filter request history" placeholder="Filter by name, method or status"
        value={query} onChange={(event) => setQuery(event.target.value)} />
    </label>
    {matches.length ? <div className="history-table"><table className="http-table">
      <thead><tr><th>Time</th><th>Method</th><th>Request</th><th>Status</th><th>Duration</th></tr></thead>
      <tbody>{matches.map((item) => { const { id, method, label, time, status, elapsed } = item; return <tr key={id}>
        <td><time dateTime={new Date(time).toISOString()}>{new Date(time).toLocaleTimeString()}</time></td>
        <td><code>{method}</code></td><td>{label}</td>
        <td className={status !== undefined && status >= 400 ? "http-failed" : undefined}>{result(item)}</td>
        <td>{elapsed === undefined ? "—" : `${elapsed.toLocaleString()} ms`}</td>
      </tr>; })}</tbody>
    </table></div> : <p className="http-hint">{items.length ? "No attempts match that filter." : "Attempts appear here after you send a request."}</p>}
  </section>;
}
