import { Search } from "lucide-react";
import { useDeferredValue, useId, useMemo, useRef, useState } from "react";
import { CollectionDialog } from "../features/http/CollectionDialogs";
import { findCommands, rememberCommand, type Command } from "./commandSearch";

let recent: readonly string[] = [];

export function CommandPalette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(query);
  const matches = useMemo(() => findCommands(commands, deferred, 50, recent), [commands, deferred]);
  const selected = Math.min(index, matches.length - 1);
  function run(command: Command) {
    recent = rememberCommand(recent, command);
    close();
    command.run();
  }
  return <CollectionDialog title="Command palette" busy={false} onClose={close} className="command-dialog">
    <label className="search-field"><Search size={15} aria-hidden="true" />
      <input autoFocus ref={input} role="combobox" aria-label="Search commands" aria-autocomplete="list"
        aria-expanded="true" aria-controls={list} aria-activedescendant={selected < 0 ? undefined : `${list}-${selected}`}
        placeholder="Find requests, collections, variables, or commands…" value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            const command = (deferred === query ? matches : findCommands(commands, query, 50, recent))[deferred === query ? Math.max(0, selected) : 0];
            if (command) run(command);
          }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
            event.preventDefault();
            const next = (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
            setIndex(next);
            document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
          }
        }} />
    </label>
    <ul className="command-list" id={list} role="listbox" aria-label="Commands">
      {matches.map((command, position) => <li role="presentation" key={command.id ?? command.label}>
        <button type="button" role="option" id={`${list}-${position}`} tabIndex={-1}
          aria-selected={position === selected} onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(command)}><span>{command.label}{command.detail && <small>{command.detail}</small>}</span>
          {command.shortcut && <kbd>{command.shortcut}</kbd>}</button>
      </li>)}
    </ul>
    {!matches.length && <p className="result-count" role="status">No matches. Try a request name, method, or command.</p>}
  </CollectionDialog>;
}
