import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("every modal dialog uses the shared focus trap and restoration behavior", () => {
  const root = fileURLToPath(new URL("../src/components", import.meta.url));
  const files = readdirSync(root, { recursive: true })
    .filter((file): file is string => typeof file === "string" && file.endsWith(".tsx"));
  const dialogs = files.filter((file) => readFileSync(join(root, file), "utf8").includes('role="dialog"'));
  assert.ok(dialogs.length > 0);
  for (const file of dialogs) {
    const source = readFileSync(join(root, file), "utf8");
    assert.match(source, /useModalFocus/, `${file} must trap focus and restore it when closed`);
  }
});
