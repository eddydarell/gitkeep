import { createHash } from "node:crypto";
import type { Signal, WorkWatchRevision } from "../../../src/signalTypes.js";
import { McpError, type ToolCaller } from "../client.js";
import { clean, httpsUrl, isRecord, text, type Adapter, type AdapterContext, type AdapterResult } from "./types.js";

export const MY_WORK_ITEMS = "wit_my_work_items";
export const WORK_ITEMS_BATCH = "wit_get_work_items_batch_by_ids";
/** The current Microsoft MCP server consolidates read operations into this tool. */
export const WORK_ITEM = "wit_work_item";
/** The modern server's read-only WIQL query tool. */
export const WORK_QUERY = "wit_query";
export const LIST_PROJECTS = "core_list_projects";
const FIELDS = ["System.Id", "System.Title", "System.State", "System.WorkItemType", "System.ChangedDate", "System.AssignedTo", "System.CommentCount", "System.Tags", "Microsoft.VSTS.Common.Priority"];
const FINISHED = /^(closed|done|removed|completed|resolved)$/i;

interface WorkItem {
  id: number;
  title?: string;
  state?: string;
  type?: string;
  changed?: string;
  priority?: number;
  tags?: string;
  url?: string;
  revisionNumber?: number;
  assigneeHash?: string | null;
  commentCount?: number | null;
}

function listOf(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (isRecord(raw)) {
    for (const key of ["workItems", "value", "results", "items"]) if (Array.isArray(raw[key])) return raw[key] as unknown[];
  }
  return [];
}

/** Reads work items whether the server returns raw Azure DevOps fields or a flattened shape. */
export function workItemsFrom(raw: unknown): WorkItem[] {
  return listOf(raw).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const fields = isRecord(entry.fields) ? entry.fields : {};
    const pick = (field: string, ...alternatives: string[]) => text(fields[field]) ?? alternatives.map((name) => text(entry[name])).find((value) => value !== undefined);
    const id = Number(entry.id ?? entry.workItemId ?? fields["System.Id"]);
    if (!Number.isInteger(id) || id < 1) return [];
    const priority = Number(fields["Microsoft.VSTS.Common.Priority"] ?? entry.priority);
    const links = isRecord(entry._links) && isRecord(entry._links.html) ? entry._links.html.href : undefined;
    const revision = Number(entry.rev);
    const rawAssignee = fields["System.AssignedTo"] ?? entry.assignedTo;
    const assignee = typeof rawAssignee === "string" ? rawAssignee : isRecord(rawAssignee) ? text(rawAssignee.uniqueName) ?? text(rawAssignee.id) ?? text(rawAssignee.descriptor) ?? text(rawAssignee.displayName) : undefined;
    const stableAssignee = assignee?.match(/<([^<>]+)>\s*$/)?.[1] ?? assignee;
    const rawComments = fields["System.CommentCount"] ?? entry.commentCount;
    const count = rawComments === undefined || rawComments === null ? null : Number(rawComments);
    return [{
      id,
      title: pick("System.Title", "title"),
      state: pick("System.State", "state"),
      type: pick("System.WorkItemType", "workItemType", "type"),
      changed: pick("System.ChangedDate", "changedDate", "changed"),
      priority: Number.isFinite(priority) ? priority : undefined,
      tags: pick("System.Tags", "tags"),
      url: httpsUrl(links) ?? httpsUrl(entry.htmlUrl) ?? httpsUrl(entry.url),
      ...(Number.isSafeInteger(revision) && revision > 0 ? { revisionNumber: revision, assigneeHash: stableAssignee ? createHash("sha256").update(stableAssignee.trim().toLowerCase()).digest("hex") : null, commentCount: count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null } : {}),
    }];
  });
}

export function signalFor(item: WorkItem, project: string, organization: string | undefined, connectorId: string, now: number, scope = "Assigned to you"): Signal {
  const blocked = /blocked/i.test(`${item.state ?? ""} ${item.tags ?? ""}`);
  const changed = item.changed && !Number.isNaN(Date.parse(item.changed)) ? new Date(item.changed).toISOString() : new Date(now).toISOString();
  const link = organization
    ? `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_workitems/edit/${item.id}`
    : item.url;
  return {
    key: `azure-devops:${connectorId}@${organization ?? "-"}/${project}#${item.id}`,
    source: "azure-devops",
    connectorId,
    kind: clean((item.type ?? "work item").toLowerCase(), 30),
    severity: blocked || item.priority === 1 ? "now" : "next",
    title: clean(item.title ?? `Work item #${item.id}`),
    reason: [scope, item.state && clean(item.state, 40), blocked ? "blocked" : item.priority === 1 ? "priority 1" : undefined].filter(Boolean).join(" · "),
    url: link,
    scope: clean(project, 60),
    updatedAt: changed,
    revision: `${item.changed ?? ""}|${item.state ?? ""}`,
  };
}

const RELEVANT_WIQL = "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ([System.AssignedTo] = @Me OR [System.CreatedBy] = @Me OR [System.Id] IN @Follows) ORDER BY [System.ChangedDate] DESC";
const revisionWiql = (items: WorkItem[], self: boolean) => `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project${self ? " AND [System.ChangedBy] = @Me" : ""} AND (${items.map((item) => `([System.Id] = ${item.id} AND [System.Rev] = ${item.revisionNumber})`).join(" OR ")})`;

function missingTool(error: unknown): boolean {
  return error instanceof McpError && (error.code === "blocked" || (error.code === "tool" && /unknown tool|tool.*not found|method not found/i.test(error.message)));
}

async function pollProject(call: ToolCaller, project: string, organization: string | undefined, context: AdapterContext): Promise<AdapterResult> {
    const { connectorId, now } = context;
    try {
      const queried = await call.call(WORK_QUERY, { action: "wiql", project, wiql: RELEVANT_WIQL, top: 200 });
      if (!isRecord(queried) || !Array.isArray(queried.workItems)) throw new McpError("tool", "Unknown tool or invalid WIQL result");
      const ids = [...new Set(workItemsFrom(queried).map((item) => item.id))];
      const inScope = new Set(ids);
      const retained = [...new Set((context.retainedWork ?? []).filter((item) => item.project === project && Number.isSafeInteger(item.id) && item.id > 0 && !inScope.has(item.id)).map((item) => item.id))];
      let partial = queried.truncated === true || ids.length >= 200 ? "Work item results reached the 200-item limit" : undefined;
      if (retained.length > 200) partial = "Some previously tracked tickets could not be checked";
      const allIds = [...ids, ...retained.slice(0, 200)];
      const items: WorkItem[] = [];
      for (let start = 0; start < allIds.length; start += 200) {
        const batch = allIds.slice(start, start + 200);
        let details: unknown;
        try { details = await call.call(WORK_ITEM, { action: "get_batch", project, ids: batch, fields: FIELDS }); }
        catch (error) {
          if (!missingTool(error)) throw error;
          details = await call.call(WORK_ITEMS_BATCH, { project, ids: batch, fields: FIELDS });
        }
        const parsed = workItemsFrom(details);
        items.push(...parsed);
        if (parsed.length !== batch.length) partial = "Some work item details could not be loaded";
      }
      if (items.some((item) => item.revisionNumber === undefined)) partial = "Some work item revisions are unavailable";
      let selfIds: Set<number> | null = null;
      let verifiedIds: Set<number> | null = null;
      const watched = items.filter((item) => item.revisionNumber !== undefined);
      if (watched.length) {
        try {
          selfIds = new Set(); verifiedIds = new Set();
          for (let start = 0; start < watched.length; start += 200) {
            const batch = watched.slice(start, start + 200);
            const batchIds = new Set(batch.map((item) => item.id));
            // Read actor first, then verify the exact revision still exists as the latest state.
            const own = await call.call(WORK_QUERY, { action: "wiql", project, wiql: revisionWiql(batch, true), top: 200 });
            const checked = await call.call(WORK_QUERY, { action: "wiql", project, wiql: revisionWiql(batch, false), top: 200 });
            if (!isRecord(checked) || !Array.isArray(checked.workItems) || !isRecord(own) || !Array.isArray(own.workItems) || (checked.truncated === true && checked.workItems.length < batch.length) || (own.truncated === true && own.workItems.length < batch.length)) throw new Error("Attribution unavailable");
            for (const item of workItemsFrom(checked)) if (batchIds.has(item.id)) verifiedIds.add(item.id);
            for (const item of workItemsFrom(own)) if (batchIds.has(item.id)) selfIds.add(item.id);
          }
          if (verifiedIds.size !== watched.length) partial = "Some work item changes could not be attributed";
        } catch { selfIds = null; verifiedIds = null; partial = "Some work item changes could not be attributed"; }
      }
      const signals = items.map((item) => {
        const signal = signalFor(item, project, organization, connectorId, now, "Assigned, created or followed");
        if (item.revisionNumber !== undefined) signal.watch = { sourceRevision: item.revisionNumber, state: item.state ?? null, assignee: item.assigneeHash ?? null, comments: item.commentCount ?? null, changedBySelf: selfIds && verifiedIds?.has(item.id) ? selfIds.has(item.id) : null, outOfScope: !inScope.has(item.id), project };
        return signal;
      }).sort((a, b) => Number(b.severity === "now") - Number(a.severity === "now") || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const previous = new Map((context.retainedWork ?? []).filter((entry) => entry.project === project).map((entry) => [entry.id, entry.sourceRevision]));
      const itemsById = new Map(items.map((item) => [item.id, item]));
      for (const signal of signals) {
        const id = Number(signal.key.match(/#(\d+)$/)?.[1]);
        const from = previous.get(id);
        const item = itemsById.get(id);
        if (!signal.watch || !item || from === undefined || signal.watch.sourceRevision <= from + 1) continue;
        const history = await historicalRevisions(call, project, item, from, context.historyBudget ?? { remaining: 0 });
        signal.watch.history = history.history;
        signal.watch.historyIncomplete = history.incomplete;
        if (history.incomplete) partial = "Some work item history is incomplete";
      }
      return { signals, partial };
    } catch (error) {
      if (!missingTool(error)) throw error;
      // Older MCP servers can still show assigned items, but cannot provide the requested full scope.
    }
    const args = { project, type: "assignedtome", includeCompleted: false, top: 50 };
    let modern = false;
    let raw: unknown;
    try { raw = await call.call(MY_WORK_ITEMS, args); }
    catch (error) {
      if (!(error instanceof McpError) || error.code !== "tool" || !/unknown tool|tool.*not found|method not found/i.test(error.message)) throw error;
      raw = await call.call(WORK_ITEM, { action: "my", ...args });
      modern = true;
    }
    const mine = workItemsFrom(raw);
    const byId = new Map(mine.map((item) => [item.id, item]));
    const lacking = mine.filter((item) => !item.title).map((item) => item.id).slice(0, 50);
    let partial: string | undefined = "Only assigned items are available; created and followed items are not loaded";
    if (lacking.length) {
      try {
        workItemsFrom(await call.call(modern ? WORK_ITEM : WORK_ITEMS_BATCH, { ...(modern ? { action: "get_batch" } : {}), project, ids: lacking, fields: FIELDS })).forEach((detail) => {
          byId.set(detail.id, { ...byId.get(detail.id), ...Object.fromEntries(Object.entries(detail).filter(([, value]) => value !== undefined)), id: detail.id });
        });
      } catch (error) {
        if (error instanceof McpError && error.code === "permission-denied") throw error;
        partial = "Some work item details could not be loaded";
      }
    }
    const signals = [...byId.values()]
      .filter((item) => !item.state || !FINISHED.test(item.state))
      .map((item) => signalFor(item, project, organization, connectorId, now))
      .sort((a, b) => Number(b.severity === "now") - Number(a.severity === "now") || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return { signals, partial };
}

/** Read a bounded sequence of prior revisions and attribute each to the signed-in user without guessing. */
async function historicalRevisions(call: ToolCaller, project: string, item: WorkItem, from: number, budget: { remaining: number }): Promise<{ history: WorkWatchRevision[]; incomplete: boolean }> {
  const to = item.revisionNumber!;
  const missing = to - from - 1;
  if (missing <= 0) return { history: [], incomplete: false };
  const count = Math.min(missing, 10, Math.floor((budget.remaining - 1) / 3));
  if (count < 1) return { history: [], incomplete: true };
  const spend = () => { if (budget.remaining <= 0) throw new Error("History budget exhausted"); budget.remaining--; };
  const history: WorkWatchRevision[] = [];
  try {
    spend();
    const listed = await call.call(WORK_ITEM, { action: "list_revisions", project, workItemId: item.id, skip: from, top: count });
    const revisions = workItemsFrom(listed).filter((entry) => entry.revisionNumber !== undefined).sort((a, b) => a.revisionNumber! - b.revisionNumber!);
    if (revisions.length !== count) return { history, incomplete: true };
    for (let index = 0; index < revisions.length; index += 1) {
      const revision = revisions[index];
      if (revision.revisionNumber !== from + index + 1 || !revision.changed || !Number.isFinite(Date.parse(revision.changed))) return { history, incomplete: true };
      const asOf = new Date(revision.changed).toISOString();
      spend();
      const raw = await call.call(WORK_ITEM, { action: "get", project, id: item.id, asOf, fields: FIELDS });
      const snapshot = workItemsFrom([raw])[0];
      if (!snapshot || snapshot.revisionNumber !== revision.revisionNumber || snapshot.id !== item.id) return { history, incomplete: true };
      const historicalQuery = (self: boolean) => `${revisionWiql([snapshot], self)} ASOF '${asOf}'`;
      spend();
      const own = await call.call(WORK_QUERY, { action: "wiql", project, wiql: historicalQuery(true), top: 1, timePrecision: true });
      spend();
      const checked = await call.call(WORK_QUERY, { action: "wiql", project, wiql: historicalQuery(false), top: 1, timePrecision: true });
      if (!isRecord(own) || !Array.isArray(own.workItems) || !isRecord(checked) || !Array.isArray(checked.workItems) || !workItemsFrom(checked).some((entry) => entry.id === item.id)) return { history, incomplete: true };
      history.push({ sourceRevision: snapshot.revisionNumber!, state: snapshot.state ?? null, assignee: snapshot.assigneeHash ?? null, comments: snapshot.commentCount ?? null, changedBySelf: workItemsFrom(own).some((entry) => entry.id === item.id) });
    }
    return { history, incomplete: count < missing };
  } catch { return { history, incomplete: true }; }
}

/** Work items assigned to, created by, or followed by the user. Read-only. */
export const azureDevOps: Adapter = {
  id: "azure-devops",
  label: "Azure DevOps",
  source: "azure-devops",
  tools: [MY_WORK_ITEMS, WORK_ITEMS_BATCH, WORK_ITEM, WORK_QUERY, LIST_PROJECTS],
  async poll(call, options, context) {
    const organization = text(options.organization);
    const configuredProject = text(options.project)?.trim();
    if (configuredProject) {
      if (context.allowedProjects && !context.allowedProjects.includes(configuredProject)) return { signals: [], availableProjects: [configuredProject], partial: "Selected projects do not include the configured project" };
      return { ...(await pollProject(call, configuredProject, organization, context)), availableProjects: [configuredProject] };
    }

    const projects: string[] = [];
    let truncated = false;
    try {
      for (let skip = 0; skip < 1000; skip += 100) {
        const raw = await call.call(LIST_PROJECTS, { stateFilter: "wellFormed", top: 100, skip });
        if (!Array.isArray(raw)) throw new McpError("tool", 'Cannot read project list; set "options.project" in mcp.json');
        const page = raw.flatMap((entry) => isRecord(entry) && typeof entry.name === "string" && entry.name.trim() ? [entry.name.trim()] : []);
        if (page.some((name) => projects.includes(name))) { truncated = true; break; }
        projects.push(...page);
        if (raw.length < 100) break;
        if (skip === 900) truncated = true;
      }
    } catch (error) {
      if (missingTool(error)) throw new McpError("tool", 'This server cannot list projects; set "options.project" in mcp.json');
      throw error;
    }
    const selected = context.allowedProjects ? projects.filter((project) => context.allowedProjects!.includes(project)) : projects;
    const results: AdapterResult[] = [];
    let failed = 0;
    let firstError: unknown;
    // Bound parallel requests so large organizations do not flood the MCP server.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, selected.length) }, async () => {
      while (next < selected.length) {
        const project = selected[next++];
        try { results.push(await pollProject(call, project, organization, context)); }
        catch (error) { failed++; firstError ??= error; }
      }
    }));
    if (selected.length && !results.length && firstError) throw firstError;
    const partials = [...new Set(results.flatMap((result) => result.partial ? [result.partial] : []))];
    if (failed) partials.push(`${failed} project${failed === 1 ? "" : "s"} could not be checked`);
    if (truncated) partials.push("Project list may be incomplete");
    if (context.allowedProjects?.some((project) => !projects.includes(project))) partials.push("Some selected projects are unavailable");
    return { signals: results.flatMap((result) => result.signals), partial: partials.length ? partials.join("; ") : undefined, availableProjects: projects };
  },
};
