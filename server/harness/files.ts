import { readdir, stat } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import type { HarnessDetection } from "./types.js";

export const home = () => process.env.GITKEEP_HOME_OVERRIDE ?? homedir();

export async function listDir(path: string) {
  return readdir(path, { withFileTypes: true }).catch(() => []);
}

export async function detectDirectory(path: string, found: string, missing: string): Promise<HarnessDetection> {
  const info = await stat(path).catch(() => null);
  return info?.isDirectory() ? { found: true, detail: found } : { found: false, detail: missing };
}

export function vscodeUserDirectory() {
  if (platform() === "darwin") return join(home(), "Library", "Application Support", "Code", "User");
  if (platform() === "win32") return join(process.env.APPDATA ?? join(home(), "AppData", "Roaming"), "Code", "User");
  return join(home(), ".config", "Code", "User");
}
