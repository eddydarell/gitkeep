import assert from "node:assert/strict";
import test from "node:test";
import { parseEnvironmentMappings, suggestEnvironments } from "../server/github/pr/deployment-config.js";

test("deployment name suggestions do not guess when more than one environment matches", () => {
  assert.deepEqual(suggestEnvironments(["development", "staging", "production"]), { dev: "development", qa: "staging", prd: "production" });
  assert.deepEqual(suggestEnvironments(["dev-eu", "dev-us", "production"]), { prd: "production" });
  assert.deepEqual(suggestEnvironments(["preview", "qa-test"]), { qa: "qa-test" });
});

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
