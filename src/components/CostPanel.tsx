import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import type { UsageSummary, UsageTotals } from "../types";
import { formatDelta, formatTokens, formatUsd, totalTokens, type CostRollup } from "../format";

type Scope = "sessions" | "today" | "all";

interface CostPanelProps {
  sessions: CostRollup;
  usage?: UsageSummary;
  compact?: boolean;
  lead?: ReactNode;
}

interface Figures {
  reported: number | undefined;
  estimated: number | undefined;
  tokens: UsageTotals["tokens"];
}

function figuresFor(scope: Scope, sessions: CostRollup, usage?: UsageSummary): Figures {
  if (scope === "sessions") {
    return {
      reported: sessions.hasReported ? sessions.reportedUsd : undefined,
      estimated: sessions.hasEstimated ? sessions.estimatedUsd : undefined,
      tokens: sessions.tokens,
    };
  }
  const totals = scope === "today" ? usage?.today : usage?.allTime;
  return { reported: totals?.reportedUsd, estimated: totals?.estimatedUsd, tokens: totals?.tokens ?? sessions.tokens };
}

/** Reported (from OpenCode) and estimated (tokens × model price) cost side by side. */
export function CostPanel({ sessions, usage, compact, lead }: CostPanelProps) {
  const [scope, setScope] = useState<Scope>("sessions");
  const figures = figuresFor(scope, sessions, usage);
  const both = figures.reported !== undefined && figures.estimated !== undefined;
  const tokens = figures.tokens;
  const gap = both ? figures.estimated! - figures.reported! : 0;
  return (
    <div className={`cost-panel ${compact ? "compact" : ""}`}>
      <div className="stat-grid">
        {lead}
        <div className="stat cost-figure reported">
          <span className="micro-label">REPORTED</span>
          <strong>{formatUsd(figures.reported)}</strong>
          <small>by OpenCode</small>
        </div>
        <div className="stat cost-figure estimated">
          <span className="micro-label">ESTIMATED</span>
          <strong>{formatUsd(figures.estimated)}</strong>
          <small>tokens × price</small>
        </div>
      </div>
      <div className="cost-foot">
        <div className="segmented" role="tablist" aria-label="Cost scope">
          {([["sessions", "Live"], ["today", "Today"], ["all", "Tracked"]] as Array<[Scope, string]>).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={scope === key} className={scope === key ? "on" : ""} onClick={() => setScope(key)}>{label}</button>
          ))}
        </div>
        <div className={`cost-delta ${gap > 0 ? "up" : gap < 0 ? "down" : ""}`}>
          {both ? <>Δ {formatDelta(figures.reported!, figures.estimated!)}</> : <>Δ needs both figures</>}
        </div>
        <div className="token-strip" title="Input · Output · Reasoning · Cache read · Cache write">
          <span><i className="dot in" />{formatTokens(tokens.input)}<small>in</small></span>
          <span><i className="dot out" />{formatTokens(tokens.output)}<small>out</small></span>
          <span><i className="dot reason" />{formatTokens(tokens.reasoning)}<small>think</small></span>
          <span><i className="dot cache" />{formatTokens(tokens.cacheRead + tokens.cacheWrite)}<small>cache</small></span>
          <span className="token-total">{formatTokens(totalTokens(tokens))}<small>total</small></span>
        </div>
      </div>
      {!compact && (
        <p className="cost-note">
          <Info size={11} />
          {scope === "sessions" ? "Sums the sessions in this realm." : `Observed by Gitkeep${usage?.trackingSince ? ` since ${new Date(usage.trackingSince).toLocaleDateString()}` : ""}.`}
          {" "}Estimates use OpenCode model pricing; reasoning is billed as output.
          {usage && usage.unpricedModels.length > 0 && ` No price for: ${usage.unpricedModels.slice(0, 2).join(", ")}.`}
        </p>
      )}
    </div>
  );
}
