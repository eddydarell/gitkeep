import { failureOf, fetchTransport, type Transport } from "./client.js";

/** Read environment names without modifying the repository. */
export async function fetchEnvironmentNames(token: string, repo: string, transport: Transport = fetchTransport): Promise<{ names: string[]; truncated: boolean }> {
  const parts = repo.split("/");
  if (parts.length !== 2 || parts.some((part) => !/^[\w.-]{1,100}$/.test(part))) throw new Error("Invalid repository");
  const query = `query RepositoryEnvironments($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { environments(first: 100) { nodes { name } pageInfo { hasNextPage } } } }`;
  const response = await transport(token, query, { owner: parts[0], name: parts[1] }, 10_000);
  const failure = failureOf(response, Date.now());
  if (failure) throw failure;
  const connection = response.body?.data?.repository?.environments;
  if (response.body?.errors?.length || !connection || !Array.isArray(connection.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") throw new Error("GitHub did not return complete environment data");
  const names = connection.nodes.flatMap((node: { name?: unknown } | null) => typeof node?.name === "string" && node.name.trim() && node.name.length <= 255 && !/[\u0000-\u001f]/.test(node.name) ? [node.name] : []);
  return { names: [...new Set<string>(names)].sort((a, b) => a.localeCompare(b)), truncated: connection.pageInfo.hasNextPage };
}
