import { Check, Database } from "lucide-react";
import { useState } from "react";
import type { Snapshot } from "../../services/workspaces";
import { palettes, type Appearance } from "../../app/useAppearance";
import { LocalApiSettings } from "./LocalApiSettings";
import { parseConcurrencyLimit } from "./networkSettings";

export function Settings({ state, busy, appearance, setConcurrency, restoreDrafts, toggleDrafts, shortcuts }: {
  state: Snapshot;
  busy: boolean;
  appearance: Appearance;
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
          {palettes.map(([value, label]) => (
            <button key={value} className="theme-option" type="button"
              aria-pressed={appearance.palette === value} onClick={() => void appearance.select(value)} disabled={busy}>
              <span aria-hidden="true" className="theme-preview" data-palette={value} />
              <span className="theme-option-label">
                {label}
                {appearance.palette === value && <Check aria-hidden="true" className="theme-option-check" size={15} />}
              </span>
            </button>
          ))}
        </div>
        <div className="appearance-controls">
          <label className="http-label">Accent
            <select className="http-input" value={appearance.accent} onChange={(event) => {
              const value = event.target.value;
              if (value === "crimson" || value === "wine" || value === "rose") appearance.setAccent(value);
            }}><option value="crimson">Crimson</option><option value="wine">Wine</option><option value="rose">Rose</option></select>
          </label>
          <label className="http-label">Density
            <select className="http-input" value={appearance.density}
              onChange={(event) => appearance.setDensity(event.target.value === "compact" ? "compact" : "comfortable")}>
              <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
            </select>
          </label>
          <label className="http-label">Editor font size
            <select className="http-input" value={appearance.fontSize} onChange={(event) => appearance.setFontSize(Number(event.target.value))}>
              {Array.from({ length: 10 }, (_, index) => index + 11).map((size) => <option key={size} value={size}>{size} px</option>)}
            </select>
          </label>
          <label className="http-label">Motion
            <select className="http-input" value={appearance.motion}
              onChange={(event) => appearance.setMotion(event.target.value === "reduced" ? "reduced" : "system")}>
              <option value="system">Follow system</option><option value="reduced">Reduced motion</option>
            </select>
          </label>
        </div>
      </div>
      <div className="setting-card">
        <h2 className="flex items-center gap-2"><Database size={17} /> Storage</h2>
        <p>Workspaces and network settings are saved in SQLite. Appearance and panel preferences are saved on this device.</p>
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
