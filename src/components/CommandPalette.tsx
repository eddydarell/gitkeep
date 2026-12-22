import * as React from "react";
import { Search, X } from "lucide-react";
import { filterCommands, type Command } from "../commandPalette";

export function CommandPalette({ commands, onClose }: { commands: readonly Command[]; onClose: () => void }) {
  const [query, setQuery] = React.useState("");
  const input = React.useRef<HTMLInputElement>(null);
  const dialog = React.useRef<HTMLElement>(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  const matches = filterCommands(commands, query);

  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === "Tab" && dialog.current) {
        const items = [...dialog.current.querySelectorAll<HTMLElement>("input, button:not(:disabled)")];
        if (!items.length) return;
        if (event.shiftKey && document.activeElement === items[0]) {
          event.preventDefault();
          items[items.length - 1].focus();
        } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
          event.preventDefault();
          items[0].focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const run = (command: Command) => { onClose(); command.run(); };
  return <div className="modal-backdrop command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} className="command-palette" role="dialog" aria-modal="true" aria-labelledby="command-title">
      <header>
        <h2 id="command-title">Village commands</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close commands"><X size={16} /></button>
      </header>
      <div className="command-search">
        <Search size={17} aria-hidden="true" />
        <input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search commands"
          placeholder="Find a panel or action…" onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0]) { event.preventDefault(); run(matches[0]); }
            else if (event.key === "ArrowDown") { event.preventDefault(); dialog.current?.querySelector<HTMLButtonElement>(".command-result")?.focus(); }
          }} />
      </div>
      <p className="command-count" role="status">{matches.length} {matches.length === 1 ? "command" : "commands"} found</p>
      <div className="command-results">
        {matches.map((command) => <button type="button" className="command-result" key={command.id} onClick={() => run(command)}>
          <strong>{command.label}</strong><span>{command.description}</span>
        </button>)}
        {!matches.length && <p className="command-empty">No matching commands.</p>}
      </div>
      <footer><kbd>Enter</kbd> open first result <kbd>Esc</kbd> close</footer>
    </section>
  </div>;
}
