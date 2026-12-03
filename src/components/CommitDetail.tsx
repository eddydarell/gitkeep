import { ArrowLeft, Check, ChevronDown, ChevronRight, Copy, GitCommitHorizontal, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { CommitDetailPayload, CommitFile } from "../types";

interface CommitDetailProps {
  villageId: string;
  hash: string;
  onBack: () => void;
  /** Open another commit, such as a parent. */
  onOpen: (hash: string) => void;
}

const STATUS: Record<string, { label: string; tone: string }> = {
  A: { label: "Added", tone: "add" }, M: { label: "Modified", tone: "mod" }, D: { label: "Deleted", tone: "del" }, T: { label: "Type changed", tone: "mod" },
};
const MAX_DIFF_LINES = 1500;

const when = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : `${date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })} · ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
};

function refKind(ref: string) {
  if (ref.startsWith("HEAD -> ")) return { text: ref.slice(8), kind: "head" };
  if (ref.startsWith("tag: ")) return { text: ref.slice(5), kind: "tag" };
  return { text: ref, kind: ref === "HEAD" ? "head" : ref.includes("/") ? "remote" : "branch" };
}

function Diff({ villageId, hash, file }: { villageId: string; hash: string; file: CommitFile }) {
  const [patch, setPatch] = useState<{ text: string; truncated: boolean } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/repositories/${encodeURIComponent(villageId)}/commits/${hash}/diff?path=${encodeURIComponent(file.path)}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not read the diff");
        if (!cancelled) setPatch({ text: body.patch as string, truncated: Boolean(body.truncated) });
      })
      .catch((issue) => { if (!cancelled) setError(issue instanceof Error ? issue.message : "Could not read the diff"); });
    return () => { cancelled = true; };
  }, [villageId, hash, file.path]);
  if (error) return <p className="commit-diff-note">{error}</p>;
  if (!patch) return <p className="commit-diff-note"><LoaderCircle size={13} className="spin" /> Reading the diff…</p>;
  if (file.binary) return <p className="commit-diff-note">Binary file: no text diff.</p>;
  const lines = patch.text.split("\n").filter((line) => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|similarity|rename )/.test(line));
  return (
    <pre className="commit-diff" aria-label={`Changes to ${file.path}`}>
      {lines.slice(0, MAX_DIFF_LINES).map((line, index) => (
        <span key={index} className={line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : ""}>{line || " "}{"\n"}</span>
      ))}
      {(lines.length > MAX_DIFF_LINES || patch.truncated) && <span className="hunk">… diff shortened{"\n"}</span>}
    </pre>
  );
}

/** One commit in full: message, parents, refs, the files it touched and, on click, each file's diff. */
export function CommitDetail({ villageId, hash, onBack, onOpen }: CommitDetailProps) {
  const [data, setData] = useState<CommitDetailPayload | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError("");
    setOpen(null);
    void fetch(`/api/repositories/${encodeURIComponent(villageId)}/commits/${hash}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not read that commit");
        if (!cancelled) setData(body as CommitDetailPayload);
      })
      .catch((issue) => { if (!cancelled) setError(issue instanceof Error ? issue.message : "Could not read that commit"); });
    return () => { cancelled = true; };
  }, [villageId, hash]);

  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(hash).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); });
  }, [hash]);

  const commit = data?.commit;
  const totals = data?.totals;
  const scale = Math.max(1, ...(data?.files ?? []).map((file) => file.additions + file.deletions));
  return (
    <div className="commit-detail">
      <button className="commit-back" onClick={onBack}><ArrowLeft size={14} />Back to the history</button>
      {error && <p className="commit-error" role="alert">{error}</p>}
      {!data && !error && <div className="quest-loading"><LoaderCircle size={20} className="spin" />Reading the commit…</div>}
      {commit && totals && (
        <>
          <header className="commit-head">
            <GitCommitHorizontal size={18} />
            <div>
              <h3>{commit.subject || "(no message)"}</h3>
              <p>{commit.author} · {when(commit.date)}{commit.committer && commit.committer !== commit.author ? ` · committed by ${commit.committer}` : ""}</p>
            </div>
          </header>
          <div className="commit-meta">
            <button className="commit-hash" onClick={copy} title="Copy the full commit id"><code>{commit.hash}</code>{copied ? <Check size={13} /> : <Copy size={13} />}</button>
            {commit.refs.map((ref) => { const label = refKind(ref); return <span key={ref} className={`git-ref git-ref-${label.kind}`}>{label.text}</span>; })}
          </div>
          {commit.parents.length > 0 && (
            <div className="commit-parents">
              <span>{commit.parents.length > 1 ? "Merge of" : "Parent"}</span>
              {commit.parents.map((parent) => <button key={parent} onClick={() => onOpen(parent)}><code>{parent.slice(0, 7)}</code></button>)}
            </div>
          )}
          {commit.body && <pre className="commit-body">{commit.body}</pre>}
          <div className="commit-totals">
            <strong>{totals.files} file{totals.files === 1 ? "" : "s"} changed</strong>
            <span className="add">+{totals.additions}</span><span className="del">−{totals.deletions}</span>
            {commit.parents.length > 1 && <small>against the first parent</small>}
          </div>
          <ul className="commit-files">
            {data.files.map((file) => {
              const status = STATUS[file.status[0]] ?? { label: file.status, tone: "mod" };
              const expanded = open === file.path;
              return (
                <li key={file.path}>
                  <button className="commit-file" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : file.path)}>
                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span className={`commit-status ${status.tone}`} title={status.label}>{file.status[0]}</span>
                    <span className="commit-path">{file.path}</span>
                    {!file.binary && <span className="commit-bar" aria-hidden="true"><i className="add" style={{ width: `${(file.additions / scale) * 100}%` }} /><i className="del" style={{ width: `${(file.deletions / scale) * 100}%` }} /></span>}
                    <span className="commit-counts">{file.binary ? "binary" : <><span className="add">+{file.additions}</span> <span className="del">−{file.deletions}</span></>}</span>
                  </button>
                  {expanded && <Diff villageId={villageId} hash={hash} file={file} />}
                </li>
              );
            })}
            {data.truncated && <li className="commit-diff-note">Showing the first {data.files.length} files.</li>}
            {!data.files.length && <li className="commit-diff-note">No file changes (an empty or merge commit).</li>}
          </ul>
        </>
      )}
    </div>
  );
}
