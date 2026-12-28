import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, ExternalLink, GitBranch, LoaderCircle, Search, X } from "lucide-react";
import type { Agent, GitHubIssue, GitHubProject, GitHubProjectItem, OpenCodeModelOption, Village, Worktree } from "../types";
import {
  MAX_QUEST_PROMPT, STARTER_QUEST_PROMPT, decodeQuestModel, encodeQuestModel, loadQuestModelValue, loadQuestPrompt,
  resetQuestPrompt, saveQuestModelValue, saveQuestPrompt,
} from "../questDefaults";
import {
  activeQuestAgents, canonicalQuestStatus, groupByQuestStatus, IN_PROGRESS_STATUS, isInProgressStatus, issueStatusMap,
  matchesQuestSearch, NO_PROJECT_STATUS, questStatusTone,
} from "../questBoard";
import { useModalFocus } from "../useModalFocus";

interface QuestBoardProps {
  village: Village;
  agents?: Agent[];
  onClose: () => void;
  onDispatch: () => void;
  playQuestSound: () => void;
}

interface GitHubPayload {
  repository: string;
  remotes: NonNullable<Village["remotes"]>;
  githubRemote?: string;
  issues: GitHubIssue[];
  projects: GitHubProject[];
  projectItems?: Record<string, GitHubProjectItem[]>;
  projectError?: string;
}

function projectItemMatchesIssue(item: GitHubProjectItem, issueNumber: number, repository?: string) {
  if (!item.type.includes("issue") || item.number !== issueNumber) return false;
  if (item.repository && repository && item.repository.toLowerCase() !== repository.toLowerCase()) return false;
  return true;
}

export function QuestBoard({ village, agents = [], onClose, onDispatch, playQuestSound }: QuestBoardProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const [data, setData] = useState<GitHubPayload | null>(null);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [selectedIssue, setSelectedIssue] = useState<GitHubIssue | null>(null);
  const [selectedProject, setSelectedProject] = useState("");
  const [projectItemCache, setProjectItemCache] = useState<Record<string, GitHubProjectItem[]>>({});
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedWorktree, setSelectedWorktree] = useState("");
  const [defaultPrompt, setDefaultPrompt] = useState(loadQuestPrompt);
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [models, setModels] = useState<OpenCodeModelOption[]>([]);
  const [defaultModel, setDefaultModel] = useState<OpenCodeModelOption | null>(null);
  const [selectedModel, setSelectedModel] = useState(loadQuestModelValue);
  const [modelError, setModelError] = useState("");
  const [acknowledgeDirty, setAcknowledgeDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const activeWorktree = worktrees.find((worktree) => worktree.path === selectedWorktree);
  const repoIssues = useMemo(() => data?.issues ?? [], [data]);
  const projectItems = selectedProject ? projectItemCache[selectedProject] ?? [] : [];
  const activeAgents = useMemo(() => activeQuestAgents(agents), [agents]);
  const issueStatuses = useMemo(
    () => issueStatusMap(projectItemCache, data?.repository ?? "", (data?.projects ?? []).map((project) => `${project.owner}:${project.number}`)),
    [projectItemCache, data],
  );
  const openIssueRows = useMemo(
    () => repoIssues.map((issue) => ({ issue, status: issueStatuses.get(issue.number) ?? NO_PROJECT_STATUS })),
    [repoIssues, issueStatuses],
  );
  const filteredOpenIssueRows = useMemo(
    () => openIssueRows.filter(({ issue }) => matchesQuestSearch(searchQuery, `#${issue.number}`, issue.number, issue.title, issue.body, issue.labels.join(" "))),
    [openIssueRows, searchQuery],
  );
  const filteredProjectItems = useMemo(
    () => projectItems.filter((item) => matchesQuestSearch(searchQuery, item.number != null ? `#${item.number}` : "", item.number, item.title, item.body, item.type, item.repository, item.status)),
    [projectItems, searchQuery],
  );
  const openGroups = useMemo(() => groupByQuestStatus(filteredOpenIssueRows, (row) => row.status), [filteredOpenIssueRows]);
  const projectGroups = useMemo(() => groupByQuestStatus(filteredProjectItems, (item) => item.status), [filteredProjectItems]);
  const groups = selectedProject ? projectGroups : openGroups;
  const totalCount = selectedProject ? projectItems.length : repoIssues.length;
  const filteredTotal = selectedProject ? filteredProjectItems.length : filteredOpenIssueRows.length;
  const activeFilter = statusFilter === "all" || groups.some((group) => group.status === statusFilter) ? statusFilter : "all";
  const visibleProjectGroups = activeFilter === "all" ? projectGroups : projectGroups.filter((group) => group.status === activeFilter);
  const visibleOpenGroups = activeFilter === "all" ? openGroups : openGroups.filter((group) => group.status === activeFilter);
  const visibleCount = (selectedProject ? visibleProjectGroups : visibleOpenGroups).reduce((sum, group) => sum + group.items.length, 0);

  const selectedStatus = selectedIssue ? canonicalQuestStatus(
    selectedProject
      ? projectItems.find((item) => projectItemMatchesIssue(item, selectedIssue.number, data?.repository))?.status
      : issueStatuses.get(selectedIssue.number),
  ) : null;
  const selectedAgent = selectedIssue ? activeAgents.get(selectedIssue.number) : undefined;
  const selectedWorking = Boolean(selectedAgent);

  const load = async () => {
    setLoading(true);
    setError("");
    setModelError("");
    try {
      const [githubResponse, worktreeResponse, modelResponse] = await Promise.all([
        fetch(`/api/github/${encodeURIComponent(village.id)}`),
        fetch(`/api/repositories/${encodeURIComponent(village.id)}/worktrees`),
        fetch(`/api/repositories/${encodeURIComponent(village.id)}/models`).catch(() => null),
      ]);
      const github = await githubResponse.json();
      const worktreeData = await worktreeResponse.json();
      if (!githubResponse.ok) throw new Error(github.error ?? "Could not load GitHub data");
      if (!worktreeResponse.ok) throw new Error(worktreeData.error ?? "Could not load worktrees");
      const payload = github as GitHubPayload;
      setData(payload);
      setProjectItemCache(payload.projectItems ?? {});
      const choices = (worktreeData.worktrees ?? []) as Worktree[];
      setWorktrees(choices);
      setSelectedWorktree((current) => choices.some((item) => item.path === current) ? current : choices[0]?.path ?? "");
      if (!modelResponse) {
        setModels([]);
        setDefaultModel(null);
        setModelError("Could not load OpenCode models");
      } else {
        try {
          const modelData = await modelResponse.json() as { models?: OpenCodeModelOption[]; defaultModel?: OpenCodeModelOption | null; error?: string };
          if (!modelResponse.ok) throw new Error(modelData.error ?? "Could not load OpenCode models");
          const list = Array.isArray(modelData.models) ? modelData.models : [];
          setModels(list);
          setDefaultModel(modelData.defaultModel ?? null);
          setSelectedModel((current) => {
            if (!current) return current;
            if (list.some((model) => encodeQuestModel(model) === current)) return current;
            saveQuestModelValue("");
            return "";
          });
        } catch (modelIssue) {
          setModels([]);
          setDefaultModel(null);
          setModelError(modelIssue instanceof Error ? modelIssue.message : "Could not load OpenCode models");
        }
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not load Quest Board");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedIssue(null);
    setSelectedProject("");
    setProjectItemCache({});
    setStatusFilter("all");
    setSearchQuery("");
    void load();
  }, [village.id]);

  const selectProject = async (value: string) => {
    setSelectedProject(value);
    setSelectedIssue(null);
    setStatusFilter("all");
    setSearchQuery("");
    if (!value || projectItemCache[value]) return;
    const [owner, number] = value.split(":");
    const project = data?.projects.find((item) => item.owner === owner && String(item.number) === number);
    if (!project) return;
    try {
      const response = await fetch(`/api/github/${encodeURIComponent(village.id)}/projects/${encodeURIComponent(project.owner)}/${project.number}/items`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not load project items");
      setProjectItemCache((current) => ({ ...current, [value]: body.items as GitHubProjectItem[] }));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not load project items");
    }
  };

  const selectRemote = async (remoteName: string) => {
    try {
      const response = await fetch(`/api/repositories/${encodeURIComponent(village.id)}/remote`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ remoteName }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not change GitHub remote");
      setSelectedProject("");
      setSelectedIssue(null);
      setProjectItemCache({});
      setStatusFilter("all");
      setSearchQuery("");
      await load();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not change remote");
    }
  };

  const selectModel = (value: string) => {
    setSelectedModel(value);
    saveQuestModelValue(value);
  };

  const trimmedPrompt = prompt.trim();
  const isDefaultPrompt = trimmedPrompt === defaultPrompt;
  const saveDefaultPrompt = () => {
    if (isDefaultPrompt || trimmedPrompt.length < 5) return;
    const saved = saveQuestPrompt(trimmedPrompt);
    if (!saved) return;
    setDefaultPrompt(saved);
    setPrompt(saved);
  };
  const resetDefaultPrompt = () => {
    resetQuestPrompt();
    setDefaultPrompt(STARTER_QUEST_PROMPT);
    setPrompt(STARTER_QUEST_PROMPT);
  };

  const dispatch = async () => {
    if (!selectedIssue || !activeWorktree) return;
    setDispatching(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/github/${encodeURIComponent(village.id)}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({
          issueNumber: selectedIssue.number,
          worktreePath: activeWorktree.path,
          prompt,
          model: decodeQuestModel(selectedModel),
          confirmed: true,
          acknowledgeDirty: acknowledgeDirty,
        }),
      });
      const body = await response.json() as { sessionId?: string; movedProjects?: string[]; projectMoveError?: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Dispatch failed");
      playQuestSound();
      const movedProjects = Array.isArray(body.movedProjects) ? body.movedProjects : [];
      if (movedProjects.length) {
        setProjectItemCache((current) => {
          const next = { ...current };
          for (const key of movedProjects) {
            next[key] = (next[key] ?? []).map((item) => projectItemMatchesIssue(item, selectedIssue.number, data?.repository)
              ? { ...item, status: IN_PROGRESS_STATUS }
              : item);
          }
          return next;
        });
      }
      const started = `Quest started in OpenCode session ${body.sessionId}`;
      if (body.projectMoveError) setNotice(`${started}. Could not move the project item to ${IN_PROGRESS_STATUS}: ${body.projectMoveError}`);
      else if (movedProjects.length) setNotice(`${started} · moved to ${IN_PROGRESS_STATUS} on the project board`);
      else setNotice(started);
      onDispatch();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not dispatch quest");
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal" role="dialog" aria-modal="true" aria-labelledby="quest-heading">
        <header className="quest-header">
          <div className="quest-emblem"><BookOpen size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">THE GUILD’S NOTICEBOARD</span><h2 id="quest-heading">Quest Board</h2><small>{data?.repository ?? village.name}</small></div>
          <button className="icon-button" aria-label="Close Quest Board" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="quest-toolbar">
          <label>GitHub remote <select value={data?.githubRemote ?? ""} onChange={(event) => void selectRemote(event.target.value)} disabled={loading || !data?.remotes.length}>
            {data?.remotes.filter((remote) => remote.repository).map((remote) => <option value={remote.name} key={remote.name}>{remote.name} · {remote.repository}</option>)}
          </select></label>
          <label>Project <select value={selectedProject} onChange={(event) => void selectProject(event.target.value)} disabled={loading || !data?.projects.length}>
            <option value="">All open issues</option>
            {data?.projects.map((project) => <option value={`${project.owner}:${project.number}`} key={`${project.owner}/${project.id}`}>{project.owner} / {project.title} · #{project.number}</option>)}
          </select></label>
        </div>

        {loading ? <div className="quest-loading"><LoaderCircle size={20} className="spin" />Loading GitHub and worktree data…</div> : (
          <div className="quest-body">
            <div className="quest-list-column">
              <div className="quest-list-title">
                <span>{selectedProject ? "PROJECT ITEMS" : "OPEN ISSUES"}</span>
                <span>{visibleCount === totalCount ? totalCount : `${visibleCount} / ${totalCount}`}</span>
              </div>
              <div className="quest-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search issues by title, label, or #number…"
                  aria-label="Search issues in this list"
                />
                {searchQuery && <button type="button" className="quest-search-clear" aria-label="Clear issue search" onClick={() => setSearchQuery("")}><X size={13} /></button>}
              </div>
              {groups.length > 0 && (
                <div className="quest-filters" role="group" aria-label="Filter issues by project status">
                  <button type="button" className={`quest-filter quest-filter-all ${activeFilter === "all" ? "active" : ""}`} aria-pressed={activeFilter === "all"} onClick={() => setStatusFilter("all")}>
                    All <span>{filteredTotal}</span>
                  </button>
                  {groups.map((group) => (
                    <button type="button" key={group.status} className={`quest-filter quest-status-${group.tone} ${activeFilter === group.status ? "active" : ""}`} aria-pressed={activeFilter === group.status} onClick={() => setStatusFilter(group.status)}>
                      <i className="quest-status-dot" aria-hidden="true" />{group.status} <span>{group.items.length}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="quest-list">
                {selectedProject && visibleProjectGroups.map((group) => (
                  <section key={group.status} className={`quest-group quest-status-${group.tone}`} aria-label={`${group.status} items`}>
                    <div className="quest-group-head">
                      <span className="quest-group-name"><i className="quest-status-dot" aria-hidden="true" />{group.status}</span>
                      <span className="quest-group-count">{group.items.length}</span>
                    </div>
                    <div className="quest-group-items">
                      {group.items.map((item) => {
                        const sameRepo = item.repository?.toLowerCase() === data?.repository.toLowerCase();
                        const isIssue = item.type.includes("issue");
                        const issue = repoIssues.find((candidate) => candidate.number === item.number);
                        const hasAgent = isIssue && sameRepo && item.number != null && activeAgents.has(item.number);
                        const inProgress = hasAgent || isInProgressStatus(item.status);
                        return (
                          <button key={item.id} disabled={!sameRepo || !isIssue || !issue} className={`quest-item ${selectedIssue?.number === issue?.number ? "selected" : ""} ${!sameRepo || !isIssue || !issue ? "unsupported" : ""}`} onClick={() => issue && setSelectedIssue(issue)}>
                            <span className="quest-item-top">
                              <span className="quest-number">{isIssue ? `#${item.number ?? "?"}` : item.type}</span>
                              {inProgress && <LoaderCircle size={13} className="quest-progress-icon spin" aria-label={hasAgent ? "Agent working on this issue" : "In progress"} />}
                            </span>
                            <strong>{item.title}</strong>
                            <small>{sameRepo ? isIssue ? issue ? "Repository issue · dispatchable" : "Issue not in the open issue list" : `${item.type} · view only` : `${item.repository ?? item.type} · view only`}</small>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
                {!selectedProject && visibleOpenGroups.map((group) => (
                  <section key={group.status} className={`quest-group quest-status-${group.tone}`} aria-label={`${group.status} issues`}>
                    <div className="quest-group-head">
                      <span className="quest-group-name"><i className="quest-status-dot" aria-hidden="true" />{group.status}</span>
                      <span className="quest-group-count">{group.items.length}</span>
                    </div>
                    <div className="quest-group-items">
                      {group.items.map(({ issue, status }) => {
                        const hasAgent = activeAgents.has(issue.number);
                        const inProgress = hasAgent || isInProgressStatus(status);
                        return (
                          <button key={issue.number} className={`quest-item ${selectedIssue?.number === issue.number ? "selected" : ""}`} onClick={() => setSelectedIssue(issue)}>
                            <span className="quest-item-top">
                              <span className="quest-number">#{issue.number}</span>
                              {inProgress && <LoaderCircle size={13} className="quest-progress-icon spin" aria-label={hasAgent ? "Agent working on this issue" : "In progress"} />}
                            </span>
                            <strong>{issue.title}</strong>
                            <small>{issue.labels.slice(0, 3).join(" · ") || "Open issue"}</small>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
                {selectedProject && !projectItems.length && <div className="quest-empty">No items found in this Project.</div>}
                {selectedProject && projectItems.length > 0 && !filteredProjectItems.length && <div className="quest-empty">No project items match your search.</div>}
                {!selectedProject && !repoIssues.length && <div className="quest-empty">No open issues found for this remote.</div>}
                {!selectedProject && repoIssues.length > 0 && !filteredOpenIssueRows.length && <div className="quest-empty">No open issues match your search.</div>}
                {!selectedProject && filteredOpenIssueRows.length > 0 && !visibleOpenGroups.length && <div className="quest-empty">No open issues match this status.</div>}
              </div>
            </div>

            <div className="quest-detail">
              {selectedIssue ? <>
                <div className="quest-detail-heading">
                  <div>
                    <div className="quest-detail-meta">
                      <span className="eyebrow">ISSUE #{selectedIssue.number}</span>
                      {selectedStatus && <span className={`quest-status-badge quest-status-${questStatusTone(selectedStatus)}`}><i className="quest-status-dot" aria-hidden="true" />{selectedStatus}</span>}
                      {selectedWorking && <span className="quest-progress-badge" title="Agent working on this issue"><LoaderCircle size={12} className="spin" />Working</span>}
                    </div>
                    <h3>{selectedIssue.title}</h3>
                  </div>
                  <a href={selectedIssue.url} target="_blank" rel="noreferrer" title="Open issue on GitHub"><ExternalLink size={16} /></a>
                </div>
                <div className="issue-body">{selectedIssue.body || "No issue description."}</div>
                <div className="dispatch-form">
                  <label>Run this quest in an existing worktree
                    <select value={selectedWorktree} onChange={(event) => { setSelectedWorktree(event.target.value); setAcknowledgeDirty(false); }}>
                      {worktrees.map((worktree) => <option value={worktree.path} key={worktree.path}>{worktree.branch} · {worktree.path}</option>)}
                    </select>
                  </label>
                  {activeWorktree?.dirty && <div className="dirty-warning"><AlertTriangle size={15} /><span>This worktree has uncommitted changes. They will remain in place; review them before dispatch.</span></div>}
                  <label>Model
                    <select value={selectedModel} onChange={(event) => selectModel(event.target.value)} disabled={loading}>
                      <option value="">Default{defaultModel ? ` · ${defaultModel.name}` : ""}</option>
                      {models.map((model) => {
                        const value = encodeQuestModel(model);
                        return <option key={value} value={value}>{model.name} · {model.providerID}/{model.id}</option>;
                      })}
                    </select>
                  </label>
                  {modelError && <small className="dispatch-hint">{modelError}</small>}
                  <label>Agent instructions<textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} maxLength={MAX_QUEST_PROMPT} /></label>
                  <div className="dispatch-default-row">
                    <small>{isDefaultPrompt ? "Using your default prompt." : "One-off instructions for this quest."}</small>
                    <div>
                      <button type="button" className="dispatch-mini" disabled={isDefaultPrompt || trimmedPrompt.length < 5} onClick={saveDefaultPrompt}>Save as default</button>
                      <button type="button" className="dispatch-mini" disabled={defaultPrompt === STARTER_QUEST_PROMPT && prompt === STARTER_QUEST_PROMPT} onClick={resetDefaultPrompt}>Reset to starter</button>
                    </div>
                  </div>
                  {activeWorktree?.dirty && <label className="dirty-ack"><input type="checkbox" checked={acknowledgeDirty} onChange={(event) => setAcknowledgeDirty(event.target.checked)} />I reviewed the uncommitted changes and want to continue.</label>}
                  <button className="dispatch-button" disabled={dispatching || !activeWorktree || (activeWorktree.dirty && !acknowledgeDirty) || prompt.trim().length < 5} onClick={() => void dispatch()}>
                    {dispatching ? <><LoaderCircle size={15} className="spin" /> Starting…</> : <><GitBranch size={15} /> Confirm &amp; start agent</>}
                  </button>
                  <small className="dispatch-disclaimer">This creates an OpenCode session and may use model credits or change files in the selected worktree.</small>
                </div>
              </> : <div className="quest-empty quest-select-hint"><BookOpen size={22} /><strong>Select an open issue</strong><span>Review the issue, instructions, branch, and working-tree status before dispatch.</span></div>}
            </div>
          </div>
        )}
        {data?.projectError && <div className="project-access-note"><AlertTriangle size={14} />{data.projectError}</div>}
        {error && <div className="quest-error"><AlertTriangle size={14} />{error}</div>}
        {notice && <div className="quest-notice">{notice}</div>}
        <footer className="quest-footer"><span><GitBranch size={13} />Existing worktree only · no automatic checkout changes</span><button onClick={() => void load()}>Refresh</button></footer>
      </section>
    </div>
  );
}
