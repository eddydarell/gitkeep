import assert from "node:assert/strict";
import test from "node:test";
import { parseEnvironmentMappings } from "../server/github/pr/deployment-config.js";

test("deployment environment mapping defaults and repository overrides", () => {
  assert.deepEqual(parseEnvironmentMappings(), {});
  assert.deepEqual(parseEnvironmentMappings("  "), {});
  assert.deepEqual(parseEnvironmentMappings('{"Acme/Service":{"prd":" production ","qa":"staging"}}'), {
    "acme/service": { prd: "production", qa: "staging" },
  });
});

test("deployment environment mappings reject malformed configuration instead of silently checking the wrong environment", () => {
  for (const value of ['broken', 'null', '[]', '{"repo":{"dev":"dev"}}', '{"a/b":[]}', '{"a/b":{"prod":"production"}}', '{"a/b":{"prd":""}}', '{"a/b":{"dev":"job:Build"}}', '{"a/b":{"qa":12}}', '{"a/b":{"qa":"line\\nbreak"}}']) {
    assert.throws(() => parseEnvironmentMappings(value), /GITKEEP_PR_ENVIRONMENTS/, value);
  }
});
