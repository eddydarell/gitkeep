import assert from "node:assert/strict";
import test from "node:test";
import { fetchEnvironmentNames } from "../server/github/pr/environment-discovery.js";
import { GithubError, type Transport } from "../server/github/pr/client.js";

test("environment discovery is read-only, scoped to the requested repository and reports truncation", async () => {
  const transport: Transport = async (_token, query, variables) => {
    assert.match(query, /query RepositoryEnvironments/);
    assert.doesNotMatch(query, /mutation/i);
    assert.deepEqual(variables, { owner: "owner", name: "repo" });
    return { status: 200, headers: {}, body: { data: { repository: { environments: { nodes: [{ name: "production" }, { name: "development" }, { name: "production" }], pageInfo: { hasNextPage: true } } } } } };
  };
  assert.deepEqual(await fetchEnvironmentNames("token", "owner/repo", transport), { names: ["development", "production"], truncated: true });
  await assert.rejects(fetchEnvironmentNames("token", "owner/repo/extra", transport), /Invalid repository/);
});

test("environment discovery never suggests incomplete or rate-limited data as complete", async () => {
  await assert.rejects(fetchEnvironmentNames("token", "owner/repo", async () => ({ status: 200, headers: {}, body: { data: { repository: null }, errors: [{ message: "denied" }] } })), /complete environment data/);
  await assert.rejects(fetchEnvironmentNames("token", "owner/repo", async () => ({ status: 429, headers: {}, body: null })), (error: unknown) => error instanceof GithubError && error.code === "rate-limited");
});
