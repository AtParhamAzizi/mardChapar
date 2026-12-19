import { Check, Database, Moon, Sun } from "lucide-react";
import { useState } from "react";
import type { Snapshot, Theme } from "../../services/workspaces";
import { LocalApiSettings } from "./LocalApiSettings";
import { parseConcurrencyLimit } from "./networkSettings";

const palettes = [
  { value: "dark", label: "Black Crimson", Icon: Moon },
  { value: "light", label: "White Crimson", Icon: Sun },
] as const;

export function Settings({ state, busy, setTheme, setConcurrency, restoreDrafts, toggleDrafts, shortcuts }: {
  state: Snapshot;
  busy: boolean;
  setTheme: (theme: Theme) => void;
  setConcurrency: (limit: number) => void;
  restoreDrafts: boolean;
  toggleDrafts: (on: boolean) => void;
  shortcuts: () => void;
}) {
  return (
    <section className="section">
      <div className="section-heading"><div><h1>Settings</h1><p>Preferences for this device.</p></div></div>
      <div className="setting-card">
        <h2>Work session</h2>
        <label className="http-label"><input type="checkbox" checked={restoreDrafts}
          onChange={(event) => toggleDrafts(event.target.checked)} /> Restore unsaved request drafts</label>
        <p>Saved tabs reopen automatically. Turning this on also stores unsaved URLs, headers, bodies, and scripts on this device. Use variables for credentials.</p>
        <button type="button" className="button self-start" onClick={shortcuts}>Keyboard shortcuts</button>
      </div>
      <NetworkSettings key={state.maxConcurrentRequests} limit={state.maxConcurrentRequests} busy={busy} save={setConcurrency} />
      <div className="setting-card">
        <h2>Appearance</h2>
        <p>Choose a palette for the desktop workspace.</p>
        <div className="theme-options" role="group" aria-label="Desktop palettes">
          {palettes.map(({ value, label, Icon }) => (
            <button key={value} className="theme-option" type="button"
              aria-pressed={state.theme === value} onClick={() => setTheme(value)} disabled={busy}>
              <span aria-hidden="true" className="theme-preview" data-palette={value} />
              <span className="theme-option-label">
                <Icon aria-hidden="true" size={16} /> {label}
                {state.theme === value && <Check aria-hidden="true" className="theme-option-check" size={15} />}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="setting-card">
        <h2 className="flex items-center gap-2"><Database size={17} /> Storage</h2>
        <p>Workspaces and preferences are saved in this SQLite database.</p>
        <code className="local-path">{state.databasePath}</code>
      </div>
      <LocalApiSettings />
    </section>
  );
}

function NetworkSettings({ limit, busy, save }: { limit: number; busy: boolean; save: (limit: number) => void }) {
  const [value, setValue] = useState(String(limit));
  const candidate = parseConcurrencyLimit(value);
  return <form className="setting-card" onSubmit={(event) => {
    event.preventDefault();
    if (candidate !== undefined && !busy) save(candidate);
  }}>
    <h2>HTTP / Network</h2>
    <label className="http-label">Maximum concurrent requests
      <input className="http-input" type="number" min={1} max={100} step={1} required value={value}
        aria-invalid={candidate === undefined} aria-describedby={candidate === undefined ? "http-concurrency-help http-concurrency-error" : "http-concurrency-help"}
        onChange={(event) => setValue(event.target.value)} />
    </label>
    <p id="http-concurrency-help">Requests above this limit wait in order. Waiting does not count toward the request timeout. Lowering the limit lets active requests finish.</p>
    {candidate === undefined && <p id="http-concurrency-error" className="http-hint">Enter a whole number from 1 to 100.</p>}
    <button className="button self-start" type="submit" disabled={busy || candidate === undefined || candidate === limit}>Save limit</button>
  </form>;
}
