import type { DeploymentEnvironment } from "./model.js";

export type EnvironmentMappings = Record<string, Partial<Record<DeploymentEnvironment, string>>>;
const STAGES = new Set(["dev", "qa", "prd"]);

/** Suggestions are advisory and must be confirmed before being used. */
export function suggestEnvironments(names: string[]): Partial<Record<DeploymentEnvironment, string>> {
  const patterns: Record<DeploymentEnvironment, RegExp> = {
    dev: /(^|[^a-z0-9])(dev|development)([^a-z0-9]|$)/i,
    qa: /(^|[^a-z0-9])(qa|test|testing|stage|staging)([^a-z0-9]|$)/i,
    prd: /(^|[^a-z0-9])(prd|prod|production)([^a-z0-9]|$)/i,
  };
  const result: Partial<Record<DeploymentEnvironment, string>> = {};
  for (const stage of ["dev", "qa", "prd"] as const) {
    const matches = names.filter((name) => patterns[stage].test(name));
    if (matches.length === 1) result[stage] = matches[0];
  }
  return result;
}

/** Optional repository-specific GitHub environment names, never workflow-job aliases. */
export function parseEnvironmentMappings(value?: string): EnvironmentMappings {
  if (!value?.trim()) return {};
  const invalid = () => new Error("GITKEEP_PR_ENVIRONMENTS must be a JSON object mapping owner/repo to dev, qa and/or prd environment names (not job: aliases)");
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw invalid(); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid();
  const result: EnvironmentMappings = {};
  for (const [repo, mapping] of Object.entries(parsed)) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !mapping || typeof mapping !== "object" || Array.isArray(mapping)) throw invalid();
    const names: Partial<Record<DeploymentEnvironment, string>> = {};
    for (const [stage, name] of Object.entries(mapping)) {
      if (!STAGES.has(stage) || typeof name !== "string" || !name.trim() || name.length > 255 || /^job:/i.test(name.trim()) || /[\u0000-\u001f]/.test(name)) throw invalid();
      names[stage as DeploymentEnvironment] = name.trim();
    }
    result[repo.toLowerCase()] = names;
  }
  return result;
}
