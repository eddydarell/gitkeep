import { useState } from "react";
import { CONNECTOR_EXAMPLE } from "./WorkBoard";

export function ConnectorGuide() {
  const [copyStatus, setCopyStatus] = useState("");
  return <details className="settings-guide">
    <summary>How to add a work integration</summary>
    <p>Add a connector to <code>~/.gitkeep/mcp.json</code>. For example, to connect Azure DevOps:</p>
    <pre>{CONNECTOR_EXAMPLE}</pre>
    <button className="subtle-button" onClick={async () => {
      try { await navigator.clipboard.writeText(CONNECTOR_EXAMPLE); setCopyStatus("Example copied."); }
      catch { setCopyStatus("Could not copy. Select the example above to copy it."); }
    }}>Copy example</button> <small role="status">{copyStatus}</small>
    <p>Run <code>chmod 600 ~/.gitkeep/mcp.json</code> and restart Gitkeep, then enable it above. Keep secrets out of the file: use environment variable references such as <code>{"${NAME}"}</code>.</p>
  </details>;
}
