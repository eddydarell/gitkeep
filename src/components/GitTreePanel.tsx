import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, GitBranch, LoaderCircle, Trees, X } from "lucide-react";
import { graphWidth, layoutGraph } from "../gitGraph";
import type { GitCommit, Village } from "../types";

interface GitTreePanelProps {
  village: Village;
  onClose: () => void;
}

interface GitLogPayload {
  commits: GitCommit[];
  truncated: boolean;
  branch: string;
}

const LANE_COLORS = ["#d9b265", "#7fb4d9", "#94c47f", "#ea8466", "#b79be0", "#e3b75f", "#6fc9bd"];
const ROW = 34;
const COLUMN = 16;
const PAD = 12;

const laneColor = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length];
const laneX = (lane: number) => PAD + lane * COLUMN;

function ago(date: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(date).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  const units: Array<[number, string]> = [[31536000, "y"], [2592000, "mo"], [86400, "d"], [3600, "h"], [60, "m"]];
  for (const [size, label] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${label} ago`;
  return "just now";
}

function refLabel(ref: string): { text: string; kind: "head" | "tag" | "remote" | "branch" } {
  if (ref.startsWith("HEAD -> ")) return { text: ref.slice(8), kind: "head" };
  if (ref.startsWith("tag: ")) return { text: ref.slice(5), kind: "tag" };
  if (ref === "HEAD") return { text: "HEAD", kind: "head" };
  return { text: ref, kind: ref.includes("/") ? "remote" : "branch" };
}

export function GitTreePanel({ village, onClose }: GitTreePanelProps) {
  const [data, setData] = useState<GitLogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/repositories/${encodeURIComponent(village.id)}/git-log`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not read the git history");
      setData(body as GitLogPayload);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not read the git history");
    } finally {
      setLoading(false);
    }
  }, [village.id]);

  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => layoutGraph(data?.commits ?? []), [data]);
  const width = PAD * 2 + (graphWidth(rows) - 1) * COLUMN;

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="quest-modal git-modal" role="dialog" aria-modal="true" aria-labelledby="git-heading">
        <header className="quest-header">
          <div className="quest-emblem"><Trees size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">THE WILLOW’S MEMORY</span><h2 id="git-heading">Git history</h2><small>{village.name}{data?.branch ? ` · on ${data.branch}` : ""}</small></div>
          <button className="icon-button" aria-label="Close git history" onClick={onClose}><X size={18} /></button>
        </header>
        {loading ? <div className="quest-loading"><LoaderCircle size={20} className="spin" />Reading the commit log…</div> : (
          <div className="git-scroll">
            {rows.map((row) => (
              <div className="git-row" key={row.commit.hash} style={{ height: ROW }}>
                <svg className="git-lanes" width={width} height={ROW} aria-hidden="true">
                  {row.before.map((waiting, lane) => {
                    if (waiting === null) return null;
                    if (waiting === row.commit.hash) {
                      return <line key={`in-${lane}`} x1={laneX(lane)} y1={0} x2={laneX(row.lane)} y2={ROW / 2} stroke={laneColor(lane)} strokeWidth={2} />;
                    }
                    return row.after[lane] === waiting
                      ? <line key={`pass-${lane}`} x1={laneX(lane)} y1={0} x2={laneX(lane)} y2={ROW} stroke={laneColor(lane)} strokeWidth={2} />
                      : null;
                  })}
                  {row.parentLanes.map((lane, order) => (
                    <line key={`out-${order}`} x1={laneX(row.lane)} y1={ROW / 2} x2={laneX(lane)} y2={ROW} stroke={laneColor(lane)} strokeWidth={2} />
                  ))}
                  <circle cx={laneX(row.lane)} cy={ROW / 2} r={5} fill={laneColor(row.lane)} stroke="var(--card)" strokeWidth={2} />
                  {row.commit.parents.length > 1 && <circle cx={laneX(row.lane)} cy={ROW / 2} r={2} fill="var(--card)" />}
                </svg>
                <div className="git-commit">
                  <div className="git-subject">
                    {row.commit.refs.map((ref) => {
                      const label = refLabel(ref);
                      return <span key={ref} className={`git-ref git-ref-${label.kind}`}>{label.text}</span>;
                    })}
                    <span title={row.commit.subject}>{row.commit.subject}</span>
                  </div>
                  <small><code>{row.commit.hash.slice(0, 7)}</code> · {row.commit.author} · {ago(row.commit.date)}</small>
                </div>
              </div>
            ))}
            {!rows.length && !error && <div className="quest-empty">This repository has no commits yet.</div>}
            {data?.truncated && <div className="quest-empty">Showing the {data.commits.length} most recent commits.</div>}
          </div>
        )}
        {error && <div className="quest-error"><AlertTriangle size={14} />{error}</div>}
        <footer className="quest-footer"><span><GitBranch size={13} />Read-only · all branches and tags</span><button onClick={() => void load()}>Refresh</button></footer>
      </section>
    </div>
  );
}
