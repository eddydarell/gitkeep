import { ArrowLeft, ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { PrDetail, PrItem } from "../prTypes";
import { relativeTime, statusChips } from "../starGirlLogic";

const REVIEW_STATE: Record<string, { label: string; tone: string }> = {
  APPROVED: { label: "Approved", tone: "good" }, CHANGES_REQUESTED: { label: "Changes requested", tone: "bad" }, COMMENTED: { label: "Commented", tone: "dim" },
  DISMISSED: { label: "Dismissed", tone: "dim" }, PENDING: { label: "Pending", tone: "dim" },
};
const DECISION: Record<string, string> = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", REVIEW_REQUIRED: "Review required" };
const MERGEABLE: Record<string, string> = { MERGEABLE: "No conflicts", CONFLICTING: "Has conflicts", UNKNOWN: "Not computed yet" };
const ROLE: Record<PrItem["role"], string> = { authored: "Yours", "review-requested": "Your review is requested", reviewed: "You reviewed it", merged: "Merged", closed: "Closed" };

interface PrDetailViewProps {
  item: PrItem;
  /** The demo realm has no GitHub to ask. */
  demo?: boolean;
  onBack: () => void;
  onVisit?: () => void;
}

/** A pull request opened from the list: what the dashboard already knows at once, and the rest from GitHub. */
export function PrDetailView({ item, demo, onBack, onVisit }: PrDetailViewProps) {
  const [detail, setDetail] = useState<PrDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setDetail(null);
    setError("");
    if (demo) return undefined;
    let cancelled = false;
    void fetch(`/api/prs/detail?repo=${encodeURIComponent(item.repo)}&number=${item.number}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not load the pull request");
        if (!cancelled) setDetail(body.detail as PrDetail);
      })
      .catch((issue) => { if (!cancelled) setError(issue instanceof Error ? issue.message : "Could not load the pull request"); });
    return () => { cancelled = true; };
  }, [item.repo, item.number, demo]);

  const chips = statusChips(item);
  const state = detail?.state ?? item.state ?? (item.mergedAt ? "MERGED" : item.role === "closed" ? "CLOSED" : "OPEN");
  const checks = detail?.checks ?? [];
  const failing = checks.filter((check) => check.state === "failure").length;
  return (
    <div className="prd">
      <button className="commit-back" onClick={onBack}><ArrowLeft size={14} />Back to the list</button>
      <header className="prd-head">
        <div className="pr-ref">{item.repo}#{item.number}<span> · {ROLE[item.role]}</span></div>
        <h3>{detail?.title ?? item.title}</h3>
        <div className="pr-chips">
          <span className={`pr-chip pr-chip-${state === "MERGED" ? "good" : state === "CLOSED" ? "bad" : "dim"}`}>{item.isDraft ? "Draft" : state === "MERGED" ? "Merged" : state === "CLOSED" ? "Closed" : "Open"}</span>
          {chips.filter((chip) => chip.key !== "draft").map((chip) => <span key={chip.key} className={`pr-chip pr-chip-${chip.tone}`}>{chip.label}</span>)}
        </div>
        <p>{item.author ? `@${item.author} · ` : ""}updated {relativeTime(item.updatedAt)}{item.mergedAt ? ` · merged ${relativeTime(item.mergedAt)}` : ""}{detail ? ` · opened ${relativeTime(detail.createdAt)}` : ""}</p>
      </header>

      <dl className="prd-facts">
        {detail && <div><dt>Branch</dt><dd><code>{detail.headRef}</code> → <code>{detail.baseRef}</code></dd></div>}
        {detail && <div><dt>Changes</dt><dd>{detail.commitCount} commit{detail.commitCount === 1 ? "" : "s"} · {detail.changedFiles} file{detail.changedFiles === 1 ? "" : "s"} · <span className="add">+{detail.additions}</span> <span className="del">−{detail.deletions}</span></dd></div>}
        <div><dt>Merge</dt><dd>{MERGEABLE[item.mergeable] ?? item.mergeable}{item.mergeStateStatus ? ` · ${item.mergeStateStatus.toLowerCase().replace(/_/g, " ")}` : ""}</dd></div>
        <div><dt>Review</dt><dd>{item.reviewDecision ? DECISION[item.reviewDecision] : "No decision yet"}</dd></div>
        <div><dt>Checks</dt><dd>{checks.length ? `${checks.length - failing} of ${checks.length} passing` : item.rollupState ? item.rollupState.toLowerCase() : "None reported"}</dd></div>
        <div><dt>Conversation</dt><dd>{item.commentCount} comment{item.commentCount === 1 ? "" : "s"} · {item.unresolvedThreadCount} of {item.threadCount} thread{item.threadCount === 1 ? "" : "s"} unresolved</dd></div>
        {item.requestedBy && <div><dt>Review requested by</dt><dd>{item.requestedBy.login ? `@${item.requestedBy.login}` : "someone"} · {relativeTime(item.requestedBy.at)}</dd></div>}
        {item.reviewRequests.length > 0 && <div><dt>Waiting on</dt><dd>{item.reviewRequests.join(", ")}</dd></div>}
        {detail && detail.labels.length > 0 && <div><dt>Labels</dt><dd>{detail.labels.join(", ")}</dd></div>}
      </dl>

      {item.latestThread && (
        <section>
          <h4>Latest open thread</h4>
          <blockquote className="prd-quote">
            <small>@{item.latestThread.author ?? "someone"}{item.latestThread.path ? ` on ${item.latestThread.path}` : ""}</small>
            <p>{item.latestThread.bodyText}</p>
            {item.latestThread.url && <a href={item.latestThread.url} target="_blank" rel="noopener noreferrer">Open the thread</a>}
          </blockquote>
        </section>
      )}

      {demo && <p className="prd-note">This is demo data. For a live repository the description, checks, reviews, comments and changed files load here from GitHub.</p>}
      {!demo && !detail && !error && <p className="prd-note"><LoaderCircle size={13} className="spin" /> Loading the description, checks and files…</p>}
      {error && <p className="prd-note prd-error" role="alert">{error}</p>}

      {detail && (
        <>
          <section><h4>Description</h4>{detail.body.trim() ? <pre className="prd-body">{detail.body}</pre> : <p className="prd-note">No description.</p>}</section>
          {checks.length > 0 && (
            <section>
              <h4>Checks</h4>
              <ul className="prd-list">{checks.map((check, index) => (
                <li key={`${check.name}-${index}`}><i className={`prd-dot ${check.state}`} aria-hidden="true" /><span>{check.name}</span><small>{check.state}</small>{check.url && <a href={check.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${check.name}`}><ExternalLink size={12} /></a>}</li>
              ))}</ul>
            </section>
          )}
          {detail.reviews.length > 0 && (
            <section>
              <h4>Reviews</h4>
              <ul className="prd-list prd-reviews">{detail.reviews.map((review, index) => {
                const meta = REVIEW_STATE[review.state] ?? { label: review.state.toLowerCase(), tone: "dim" };
                return <li key={`${review.author}-${index}`}><div><strong>@{review.author}</strong><span className={`pr-chip pr-chip-${meta.tone}`}>{meta.label}</span>{review.at && <small>{relativeTime(review.at)}</small>}</div>{review.body && <p>{review.body}</p>}</li>;
              })}</ul>
            </section>
          )}
          {detail.comments.length > 0 && (
            <section>
              <h4>Recent comments</h4>
              <ul className="prd-list prd-reviews">{detail.comments.map((comment, index) => (
                <li key={`${comment.at}-${index}`}><div><strong>@{comment.author ?? "someone"}</strong><small>{relativeTime(comment.at)}</small></div><p>{comment.body}</p></li>
              ))}</ul>
            </section>
          )}
          {detail.files.length > 0 && (
            <section>
              <h4>Files changed</h4>
              <ul className="prd-list prd-files">{detail.files.map((file) => (
                <li key={file.path}><span className="commit-path" title={file.path}>{file.path}</span><span className="commit-counts"><span className="add">+{file.additions}</span> <span className="del">−{file.deletions}</span></span></li>
              ))}{detail.filesTruncated && <li><small>Showing the first {detail.files.length} of {detail.changedFiles} files.</small></li>}</ul>
            </section>
          )}
        </>
      )}
      <a className="prd-open" href={item.url} target="_blank" rel="noopener noreferrer" onClick={onVisit}><ExternalLink size={14} />Open on GitHub</a>
    </div>
  );
}
