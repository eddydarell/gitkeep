import type { Signal } from "../../../src/signalTypes.js";
import { McpError } from "../client.js";
import { clean, httpsUrl, isRecord, text, type Adapter } from "./types.js";

export const MY_WORK_ITEMS = "wit_my_work_items";
export const WORK_ITEMS_BATCH = "wit_get_work_items_batch_by_ids";
const FIELDS = ["System.Id", "System.Title", "System.State", "System.WorkItemType", "System.ChangedDate", "System.Tags", "Microsoft.VSTS.Common.Priority"];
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
    return [{
      id,
      title: pick("System.Title", "title"),
      state: pick("System.State", "state"),
      type: pick("System.WorkItemType", "workItemType", "type"),
      changed: pick("System.ChangedDate", "changedDate", "changed"),
      priority: Number.isFinite(priority) ? priority : undefined,
      tags: pick("System.Tags", "tags"),
      url: httpsUrl(links) ?? httpsUrl(entry.htmlUrl) ?? httpsUrl(entry.url),
    }];
  });
}

export function signalFor(item: WorkItem, project: string, organization: string | undefined, connectorId: string, now: number): Signal {
  const blocked = /blocked/i.test(`${item.state ?? ""} ${item.tags ?? ""}`);
  const changed = item.changed && !Number.isNaN(Date.parse(item.changed)) ? new Date(item.changed).toISOString() : new Date(now).toISOString();
  const link = organization
    ? `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_workitems/edit/${item.id}`
    : item.url;
  return {
    key: `azure-devops:${organization ?? "-"}/${project}#${item.id}`,
    source: "azure-devops",
    connectorId,
    kind: clean((item.type ?? "work item").toLowerCase(), 30),
    severity: blocked || item.priority === 1 ? "now" : "next",
    title: clean(item.title ?? `Work item #${item.id}`),
    reason: ["Assigned to you", item.state && clean(item.state, 40), blocked ? "blocked" : item.priority === 1 ? "priority 1" : undefined].filter(Boolean).join(" · "),
    url: link,
    scope: clean(project, 60),
    updatedAt: changed,
    revision: `${item.changed ?? ""}|${item.state ?? ""}`,
  };
}

/** Work items assigned to you, from the Azure DevOps MCP server. Read-only. */
export const azureDevOps: Adapter = {
  id: "azure-devops",
  label: "Azure DevOps",
  source: "azure-devops",
  tools: [MY_WORK_ITEMS, WORK_ITEMS_BATCH],
  async poll(call, options, { connectorId, now }) {
    const project = text(options.project);
    if (!project) throw new McpError("tool", 'Set "options.project" for this connector in mcp.json');
    const organization = text(options.organization);
    const mine = workItemsFrom(await call.call(MY_WORK_ITEMS, { project, type: "assignedtome", includeCompleted: false, top: 50 }));
    const byId = new Map(mine.map((item) => [item.id, item]));
    const lacking = mine.filter((item) => !item.title).map((item) => item.id).slice(0, 50);
    let partial: string | undefined;
    if (lacking.length) {
      try {
        workItemsFrom(await call.call(WORK_ITEMS_BATCH, { project, ids: lacking, fields: FIELDS })).forEach((detail) => {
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
  },
};
