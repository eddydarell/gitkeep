import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BookOpen, ExternalLink, GitBranch, LoaderCircle, X } from "lucide-react";
import type { GitHubIssue, GitHubProject, GitHubProjectItem, Village, Worktree } from "../types";

interface QuestBoardProps {
  village: Village;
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
  projectError?: string;
}

const STARTER_PROMPT = "Investigate this issue, implement the necessary fix in the selected worktree, and run relevant tests. Do not overwrite unrelated changes.";

export function QuestBoard({ village, onClose, onDispatch, playQuestSound }: QuestBoardProps) {
  const [data, setData] = useState<GitHubPayload | null>(null);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [selectedIssue, setSelectedIssue] = useState<GitHubIssue | null>(null);
  const [selectedProject, setSelectedProject] = useState("");
  const [projectItems, setProjectItems] = useState<GitHubProjectItem[]>([]);
  const [selectedWorktree, setSelectedWorktree] = useState("");
  const [prompt, setPrompt] = useState(STARTER_PROMPT);
  const [acknowledgeDirty, setAcknowledgeDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const activeWorktree = worktrees.find((worktree) => worktree.path === selectedWorktree);
  const repoIssues = useMemo(() => data?.issues ?? [], [data]);
  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [githubResponse, worktreeResponse] = await Promise.all([
        fetch(`/api/github/${encodeURIComponent(village.id)}`),
        fetch(`/api/repositories/${encodeURIComponent(village.id)}/worktrees`),
      ]);
      const github = await githubResponse.json();
      const worktreeData = await worktreeResponse.json();
      if (!githubResponse.ok) throw new Error(github.error ?? "Could not load GitHub data");
      if (!worktreeResponse.ok) throw new Error(worktreeData.error ?? "Could not load worktrees");
      setData(github as GitHubPayload);
      const choices = (worktreeData.worktrees ?? []) as Worktree[];
      setWorktrees(choices);
      setSelectedWorktree((current) => choices.some((item) => item.path === current) ? current : choices[0]?.path ?? "");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not load Quest Board");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedIssue(null);
    setSelectedProject("");
    setProjectItems([]);
    void load();
  }, [village.id]);

  const selectProject = async (value: string) => {
    setSelectedProject(value);
    setSelectedIssue(null);
    setProjectItems([]);
    if (!value) return;
    const [owner, number] = value.split(":");
    const project = data?.projects.find((item) => item.owner === owner && String(item.number) === number);
    if (!project) return;
    try {
      const response = await fetch(`/api/github/${encodeURIComponent(village.id)}/projects/${encodeURIComponent(project.owner)}/${project.number}/items`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not load project items");
      setProjectItems(body.items as GitHubProjectItem[]);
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
      await load();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not change remote");
    }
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
          confirmed: true,
          acknowledgeDirty: acknowledgeDirty,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Dispatch failed");
      playQuestSound();
      setNotice(`Quest started in OpenCode session ${body.sessionId}`);
      onDispatch();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not dispatch quest");
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="quest-modal" role="dialog" aria-modal="true" aria-labelledby="quest-heading">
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
              <div className="quest-list-title"><span>{selectedProject ? "PROJECT ITEMS" : "OPEN ISSUES"}</span><span>{selectedProject ? projectItems.length : repoIssues.length}</span></div>
              <div className="quest-list">
                {selectedProject && projectItems.map((item) => {
                  const sameRepo = item.repository?.toLowerCase() === data?.repository.toLowerCase();
                  const isIssue = item.type.includes("issue");
                  const issue = repoIssues.find((candidate) => candidate.number === item.number);
                  return (
                    <button key={item.id} disabled={!sameRepo || !isIssue || !issue} className={`quest-item ${selectedIssue?.number === issue?.number ? "selected" : ""} ${!sameRepo || !isIssue || !issue ? "unsupported" : ""}`} onClick={() => issue && setSelectedIssue(issue)}>
                      <span className="quest-number">{isIssue ? `#${item.number ?? "?"}` : item.type}</span>
                      <strong>{item.title}</strong>
                      <small>{sameRepo ? isIssue ? issue ? "Repository issue · dispatchable" : "Issue not in the open issue list" : `${item.type} · view only` : `${item.repository ?? item.type} · view only`}</small>
                    </button>
                  );
                })}
                {!selectedProject && repoIssues.map((issue) => (
                  <button key={issue.number} className={`quest-item ${selectedIssue?.number === issue.number ? "selected" : ""}`} onClick={() => setSelectedIssue(issue)}>
                    <span className="quest-number">#{issue.number}</span><strong>{issue.title}</strong><small>{issue.labels.slice(0, 3).join(" · ") || "Open issue"}</small>
                  </button>
                ))}
                {selectedProject && !projectItems.length && <div className="quest-empty">No items found in this Project.</div>}
                {!selectedProject && !repoIssues.length && <div className="quest-empty">No open issues found for this remote.</div>}
              </div>
            </div>

            <div className="quest-detail">
              {selectedIssue ? <>
                <div className="quest-detail-heading"><div><span className="eyebrow">ISSUE #{selectedIssue.number}</span><h3>{selectedIssue.title}</h3></div><a href={selectedIssue.url} target="_blank" rel="noreferrer" title="Open issue on GitHub"><ExternalLink size={16} /></a></div>
                <div className="issue-body">{selectedIssue.body || "No issue description."}</div>
                <div className="dispatch-form">
                  <label>Run this quest in an existing worktree
                    <select value={selectedWorktree} onChange={(event) => { setSelectedWorktree(event.target.value); setAcknowledgeDirty(false); }}>
                      {worktrees.map((worktree) => <option value={worktree.path} key={worktree.path}>{worktree.branch} · {worktree.path}</option>)}
                    </select>
                  </label>
                  {activeWorktree?.dirty && <div className="dirty-warning"><AlertTriangle size={15} /><span>This worktree has uncommitted changes. They will remain in place; review them before dispatch.</span></div>}
                  <label>Agent instructions<textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} maxLength={12000} /></label>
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
