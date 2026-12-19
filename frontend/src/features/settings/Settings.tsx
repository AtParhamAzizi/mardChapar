import { Check, Database, Moon, Sun } from "lucide-react";
import type { Snapshot, Theme } from "../../services/workspaces";
import { LocalApiSettings } from "./LocalApiSettings";

const palettes = [
  { value: "dark", label: "Black Crimson", Icon: Moon },
  { value: "light", label: "White Crimson", Icon: Sun },
] as const;

export function Settings({ state, busy, setTheme, restoreDrafts, toggleDrafts, shortcuts }: {
  state: Snapshot;
  busy: boolean;
  setTheme: (theme: Theme) => void;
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
