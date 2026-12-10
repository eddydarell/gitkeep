import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { hydrateSettings, installSettingsSync } from "./settingsSync";
import "./styles.css";

installSettingsSync();
// Load saved settings before anything reads them, so a restart (or a different window) opens exactly as you left it.
void hydrateSettings().finally(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
