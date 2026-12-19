import { Search } from "lucide-react";
import { useId, useRef, useState } from "react";
import { CollectionDialog } from "../features/http/CollectionDialogs";

export type Command = { label: string; keywords?: string; shortcut?: string; run: () => void };

export function CommandPalette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const matches = commands.filter(({ label, keywords }) => query.trim().toLowerCase().split(/\s+/)
    .every((term) => (label + " " + (keywords ?? "")).toLowerCase().includes(term)));
  const selected = Math.min(index, matches.length - 1);
  function run(command: Command) {
    close();
    command.run();
  }
  return <CollectionDialog title="Command palette" busy={false} onClose={close} className="command-dialog">
    <label className="search-field"><Search size={15} aria-hidden="true" />
      <input autoFocus ref={input} role="combobox" aria-label="Search commands" aria-autocomplete="list"
        aria-expanded="true" aria-controls={list} aria-activedescendant={selected < 0 ? undefined : `${list}-${selected}`}
        placeholder="Go to a view or run a command…" value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && matches[selected]) { event.preventDefault(); run(matches[selected]); }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
            event.preventDefault();
            const next = (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
            setIndex(next);
            document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
          }
        }} />
    </label>
    <ul className="command-list" id={list} role="listbox" aria-label="Commands">
      {matches.map((command, position) => <li role="presentation" key={command.label}>
        <button type="button" role="option" id={`${list}-${position}`} tabIndex={-1}
          aria-selected={position === selected} onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(command)}>{command.label}{command.shortcut && <kbd>{command.shortcut}</kbd>}</button>
      </li>)}
    </ul>
    {!matches.length && <p className="result-count" role="status">No matching commands.</p>}
  </CollectionDialog>;
}
