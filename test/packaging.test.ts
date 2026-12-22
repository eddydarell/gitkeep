import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the npm lockfile uses public package URLs and matches direct dependencies", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  assert.deepEqual(lock.packages[""].dependencies, manifest.dependencies);
  assert.deepEqual(lock.packages[""].devDependencies, manifest.devDependencies);
  for (const [name, entry] of Object.entries(lock.packages) as Array<[string, { resolved?: string }]>) {
    if (entry.resolved) assert.equal(new URL(entry.resolved).hostname, "registry.npmjs.org", `${name} must not require a private registry`);
  }
});
