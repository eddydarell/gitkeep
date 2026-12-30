import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, GitBranch, LoaderCircle, Pause, Play, RotateCcw, SkipForward, Trees, X } from "lucide-react";
import { graphWidth, layoutGraph, type GraphRow } from "../gitGraph";
import type { GitCommit, Village } from "../types";
import { CommitDetail } from "./CommitDetail";
import "./GitTree.css";
import { useModalFocus } from "../useModalFocus";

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
/** The whole history takes about this long to grow, however many commits there are. */
const BUILD_MS = 9000;
const POLL_MS = 15_000;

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

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const easeOutBack = (x: number) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2);

/** A line that grows from its lower end towards its upper end; `g` is how far it has got (0 to 1). */
function Growing({ x1, y1, x2, y2, g, color }: { x1: number; y1: number; x2: number; y2: number; g: number; color: string }) {
  if (g <= 0) return null;
  const lowerFirst = y1 >= y2;
  const [bx, by, tx, ty] = lowerFirst ? [x1, y1, x2, y2] : [x2, y2, x1, y1];
  return <line x1={bx} y1={by} x2={bx + (tx - bx) * g} y2={by + (ty - by) * g} stroke={color} strokeWidth={2} strokeLinecap="round" />;
}

interface TreeRowProps {
  row: GraphRow;
  /** How far the tree has grown through this row: 0 not reached, 1 complete. */
  f: number;
  width: number;
  fresh: boolean;
  onOpen: (hash: string) => void;
}

/**
 * One commit. While the tree grows, the branch comes up from below (the lines under the node, then the node pops with a
 * ring, then the branch carries on upwards to wherever the next node will be) and the commit text sprouts beside it.
 */
const TreeRow = memo(function TreeRow({ row, f, width, fresh, onOpen }: TreeRowProps) {
  const growing = f > 0 && f < 1;
  const half = ROW / 2;
  const below = clamp01(f / 0.5);
  const above = clamp01((f - 0.5) / 0.5);
  const pop = clamp01((f - 0.42) / 0.4);
  const scale = pop === 0 ? 0 : growing ? easeOutBack(pop) : 1;
  const ring = growing ? clamp01((f - 0.5) / 0.5) : 1;
  const textOpacity = growing ? clamp01((f - 0.55) / 0.3) : 1;
  const color = laneColor(row.lane);
  return (
    <button className={`git-row ${fresh ? "git-row-fresh" : ""}`} style={{ height: ROW, visibility: f <= 0 ? "hidden" : "visible" }} onClick={() => onOpen(row.commit.hash)}
      aria-label={`${row.commit.subject}, ${row.commit.hash.slice(0, 7)}. Show details`} tabIndex={f <= 0 ? -1 : 0}>
      <svg className="git-lanes" width={width} height={ROW} aria-hidden="true">
        {row.before.map((waiting, lane) => {
          if (waiting === null) return null;
          if (waiting === row.commit.hash) return <Growing key={`in-${lane}`} x1={laneX(lane)} y1={0} x2={laneX(row.lane)} y2={half} g={above} color={laneColor(lane)} />;
          return row.after[lane] === waiting ? <Growing key={`pass-${lane}`} x1={laneX(lane)} y1={0} x2={laneX(lane)} y2={ROW} g={f} color={laneColor(lane)} /> : null;
        })}
        {row.parentLanes.map((lane, order) => <Growing key={`out-${order}`} x1={laneX(row.lane)} y1={half} x2={laneX(lane)} y2={ROW} g={below} color={laneColor(lane)} />)}
        {growing && ring > 0 && ring < 1 && <circle cx={laneX(row.lane)} cy={half} r={5 + ring * 11} fill="none" stroke={color} strokeWidth={2} opacity={(1 - ring) * 0.8} />}
        {scale > 0 && <circle cx={laneX(row.lane)} cy={half} r={5 * scale} fill={color} stroke="var(--card)" strokeWidth={2} />}
        {scale > 0 && row.commit.parents.length > 1 && <circle cx={laneX(row.lane)} cy={half} r={2 * scale} fill="var(--card)" />}
      </svg>
      <div className="git-commit" style={growing ? { opacity: textOpacity, transform: `translateX(${(1 - textOpacity) * -10}px)` } : undefined}>
        <div className="git-subject">
          {row.commit.refs.map((ref) => {
            const kind = refLabel(ref);
            return <span key={ref} className={`git-ref git-ref-${kind.kind}`}>{kind.text}</span>;
          })}
          <span title={row.commit.subject}>{row.commit.subject}</span>
        </div>
        <small><code>{row.commit.hash.slice(0, 7)}</code> · {row.commit.author} · {ago(row.commit.date)}</small>
      </div>
    </button>
  );
});

export function GitTreePanel({ village, onClose }: GitTreePanelProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose, undefined, false);
  const [data, setData] = useState<GitLogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [grown, setGrown] = useState(0);
  const [finished, setFinished] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [follow, setFollow] = useState(true);
  const progress = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const known = useRef<Set<string>>(new Set());
  const reduceMotion = useMemo(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const response = await fetch(`/api/repositories/${encodeURIComponent(village.id)}/git-log`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not read the git history");
      const payload = body as GitLogPayload;
      const added = known.current.size ? payload.commits.filter((commit) => !known.current.has(commit.hash)).map((commit) => commit.hash) : [];
      known.current = new Set(payload.commits.map((commit) => commit.hash));
      if (added.length) {
        setFresh(new Set(added));
        window.setTimeout(() => setFresh(new Set()), 6000);
      }
      setData(payload);
    } catch (issue) {
      if (!silent) setError(issue instanceof Error ? issue.message : "Could not read the git history");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [village.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const id = window.setInterval(() => void load(true), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !selected) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, selected]);

  const rows = useMemo(() => layoutGraph(data?.commits ?? []), [data]);
  const total = rows.length;
  const width = PAD * 2 + (graphWidth(rows) - 1) * COLUMN;
  const shown = finished ? total : Math.min(grown, total);
  const frontIndex = Math.max(0, total - 1 - Math.floor(shown));

  useEffect(() => {
    if (!playing || finished || !total) return undefined;
    const perCommit = Math.min(240, Math.max(40, BUILD_MS / total)) / speed;
    let frame = 0;
    let last = performance.now();
    const step = (time: number) => {
      progress.current = Math.min(total, progress.current + Math.min(100, time - last) / perCommit);
      last = time;
      setGrown(progress.current);
      if (progress.current >= total) {
        setFinished(true);
        return;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, finished, total, speed]);

  useEffect(() => {
    const element = scroller.current;
    if (!element || finished || !follow || !shown) return;
    element.scrollTop = Math.max(0, frontIndex * ROW - element.clientHeight / 2);
  }, [shown, finished, follow, frontIndex]);

  useLayoutEffect(() => {
    if (!selected && scroller.current) scroller.current.scrollTop = savedScroll.current;
  }, [selected]);

  const replay = () => {
    if (reduceMotion) return;
    progress.current = 0;
    setGrown(0);
    setFinished(false);
    setPlaying(true);
    setFollow(true);
    if (scroller.current) scroller.current.scrollTop = Math.max(0, total * ROW);
  };
  const skip = () => {
    setFinished(true);
    setFollow(false);
  };
  const open = (hash: string) => {
    if (scroller.current) savedScroll.current = scroller.current.scrollTop;
    setSelected(hash);
  };
  const front = rows[frontIndex]?.commit;
  const label = finished
    ? `${total} commit${total === 1 ? "" : "s"}${data?.truncated ? " (most recent)" : ""}`
    : `Growing the tree · ${front ? new Date(front.date).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : ""} · ${Math.min(total, Math.floor(shown) + 1)}/${total}`;

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal git-modal" role="dialog" aria-modal="true" aria-labelledby="git-heading">
        <header className="quest-header">
          <div className="quest-emblem"><Trees size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">THE WILLOW’S MEMORY</span><h2 id="git-heading">Git history</h2><small>{village.name}{data?.branch ? ` · on ${data.branch}` : ""}</small></div>
          <button className="icon-button" aria-label="Close git history" onClick={onClose}><X size={18} /></button>
        </header>
        {selected ? (
          <div className="git-scroll"><CommitDetail villageId={village.id} hash={selected} onBack={() => setSelected(null)} onOpen={setSelected} /></div>
        ) : loading ? <div className="quest-loading"><LoaderCircle size={20} className="spin" />Reading the commit log…</div> : (
          <>
            <div className="git-controls">
              <button className="git-control" onClick={() => (finished ? replay() : setPlaying((on) => !on))} aria-label={finished ? "Replay the tree growing" : playing ? "Pause" : "Play"} title={finished ? "Replay" : playing ? "Pause" : "Play"}>
                {finished ? <RotateCcw size={14} /> : playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              {!finished && <button className="git-control" onClick={skip} aria-label="Skip to the full tree" title="Skip to the end"><SkipForward size={14} /></button>}
              <select className="git-speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} aria-label="Animation speed">
                <option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
              </select>
              <span className="git-progress-label" aria-live="off">{label}</span>
              <div className="git-progress" aria-hidden="true"><i style={{ width: `${total ? (Math.min(shown, total) / total) * 100 : 0}%` }} /></div>
            </div>
            <div className="git-scroll" ref={scroller} onWheel={() => setFollow(false)} onTouchMove={() => setFollow(false)}>
              {rows.map((row, index) => {
                const f = finished ? 1 : clamp01(shown - (total - 1 - index));
                return <TreeRow key={row.commit.hash} row={row} f={f} width={width} fresh={fresh.has(row.commit.hash)} onOpen={open} />;
              })}
              {!rows.length && !error && <div className="quest-empty">This repository has no commits yet.</div>}
              {data?.truncated && finished && <div className="quest-empty">Showing the {data.commits.length} most recent commits.</div>}
            </div>
          </>
        )}
        {error && <div className="quest-error"><AlertTriangle size={14} />{error}</div>}
        <footer className="quest-footer"><span><GitBranch size={13} />Read-only · all branches and tags · updates live</span><button onClick={() => void load()}>Refresh</button></footer>
      </section>
    </div>
  );
}
