import { build } from "esbuild";
import { chmod, copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const resources = resolve(root, "src-tauri/resources");
if (process.platform !== "darwin") throw new Error("The desktop build currently targets macOS only.");
if (Number(process.versions.node.split(".")[0]) < 20) throw new Error("Node 20 or newer is required.");
const targetArch = process.env.TAURI_ENV_ARCH;
const nodeArch = process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x86_64" : process.arch;
if (targetArch && targetArch !== nodeArch) {
  throw new Error(`Node architecture ${process.arch} does not match desktop target ${targetArch}. Use a matching Node binary.`);
}
const libraries = execFileSync("/usr/bin/otool", ["-L", process.execPath], { encoding: "utf8" }).split("\n").slice(1)
  .map((line) => line.trim().split(" (compatibility version")[0]).filter(Boolean);
const external = libraries.filter((path) => !path.startsWith("/usr/lib/") && !path.startsWith("/System/Library/"));
if (external.length) throw new Error(`Node depends on libraries outside macOS: ${external.join(", ")}. Use a standalone Node distribution to build the app.`);
await mkdir(resources, { recursive: true });
await copyFile(process.execPath, resolve(resources, "node"));
await chmod(resolve(resources, "node"), 0o755);
await build({
  entryPoints: [resolve(root, "server/index.ts")],
  outfile: resolve(resources, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
console.log(`Prepared macOS ${process.arch} Node ${process.versions.node} and bundled server.`);
