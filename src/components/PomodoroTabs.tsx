import { Bot, ChevronLeft, ChevronRight, Download, ExternalLink, FolderOpen, Pencil, RefreshCw, Trash2, X, Check, SkipForward } from "lucide-react";
import { useMemo, useState } from "react";
import {
  KIND_LABEL, POMODORO_MUSIC_PRESETS, SESSION_KINDS, buildReport, dayTotals, formatDuration, localDay, musicLinkForPreset, parseMusicLink, rangeBounds, shiftAnchor, toCsv,
  type PomodoroMusicPreset, type ReportRange, type SessionKind, type SessionRecord,
} from "../pomodoro";
import type { MusicLibrary } from "../pomodoroApi";
import { setMusicFolder } from "../pomodoroApi";
import { spotifyUriFromLink } from "../spotify";
import type { PomodoroPrefs } from "../usePomodoro";
import type { SpotifyHook } from "../useSpotify";
import { SpotifyMini } from "./SpotifyMini";

const time = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const dayLabel = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function downloadCsv(sessions: readonly SessionRecord[], filename: string) {
  const url = URL.createObjectURL(new Blob([toCsv(sessions)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface SessionActions {
  onRename: (id: string, patch: { name?: string; notes?: string; goal?: string }) => Promise<boolean>;
  onDelete: (id: string) => void;
}

function SessionRow({ session, onRename, onDelete, showDay }: { session: SessionRecord; showDay?: boolean } & SessionActions) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(session.name);
  const [notes, setNotes] = useState(session.notes ?? "");
  const save = async () => {
    if (await onRename(session.id, { name, notes })) setEditing(false);
  };
  return (
    <article className={`pom-session ${session.status}`}>
      <header>
        <span className={`pom-kind ${session.kind}`}>{KIND_LABEL[session.kind]}</span>
        {editing
          ? <input className="pom-inline" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} aria-label="Session name" autoFocus />
          : <strong>{session.name}</strong>}
        <span className={`pom-status ${session.status}`}>{session.status === "completed" ? "Completed" : "Interrupted"}</span>
        <div className="pom-row-actions">
          {editing
            ? <><button aria-label="Save" onClick={() => void save()}><Check size={13} /></button><button aria-label="Cancel" onClick={() => setEditing(false)}><X size={13} /></button></>
            : <button aria-label={`Rename ${session.name}`} title="Rename or add notes" onClick={() => setEditing(true)}><Pencil size={13} /></button>}
          <button aria-label={`Delete ${session.name}`} title="Delete" onClick={() => { if (window.confirm(`Delete "${session.name}"? This removes it from reports.`)) onDelete(session.id); }}><Trash2 size={13} /></button>
        </div>
      </header>
      <p className="pom-session-meta">
        {showDay ? `${dayLabel(session.startedAt)} · ` : ""}{time(session.startedAt)}–{time(session.endedAt)} · {formatDuration(session.focusMs)} focus · {session.roundsCompleted}/{session.roundsPlanned} rounds
        {session.realmName ? ` · ${session.realmName}` : ""}
      </p>
      {session.goal && <p className="pom-session-goal">Goal: {session.goal}</p>}
      {editing
        ? <textarea className="pom-notes" value={notes} maxLength={1000} onChange={(event) => setNotes(event.target.value)} placeholder="Notes" aria-label="Session notes" />
        : session.notes && <p className="pom-session-notes">{session.notes}</p>}
      {session.agents.length > 0 && (
        <p className="pom-session-agents"><Bot size={12} />{session.agents.map((agent) => `${agent.name}${agent.sessionTitle ? ` “${agent.sessionTitle}”` : ""}${agent.model ? ` · ${agent.model.split("/").pop()}` : ""}`).join(", ")}</p>
      )}
    </article>
  );
}

/* ---------- calendar ---------- */

export function CalendarTab({ sessions, ...actions }: { sessions: SessionRecord[] } & SessionActions) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selected, setSelected] = useState(() => localDay(new Date()));
  const totals = useMemo(() => dayTotals(sessions), [sessions]);
  const maxFocus = useMemo(() => Math.max(1, ...[...totals.values()].map((entry) => entry.focusMs)), [totals]);
  const offset = (month.getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((offset + count) / 7) * 7 }, (_, index) => {
    const day = index - offset + 1;
    return day >= 1 && day <= count ? localDay(new Date(month.getFullYear(), month.getMonth(), day)) : null;
  });
  const today = localDay(new Date());
  const chosen = useMemo(() => sessions.filter((session) => localDay(session.startedAt) === selected).sort((a, b) => a.startedAt - b.startedAt), [sessions, selected]);
  return (
    <div className="pom-calendar">
      <div className="pom-nav">
        <button aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={16} /></button>
        <strong>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong>
        <button aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={16} /></button>
      </div>
      <div className="pom-weekdays" aria-hidden="true">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => <span key={name}>{name}</span>)}</div>
      <div className="pom-days" role="grid" aria-label="Sessions by day">
        {cells.map((day, index) => {
          if (!day) return <span key={index} className="pom-day empty" />;
          const entry = totals.get(day);
          const level = entry ? Math.max(1, Math.ceil((entry.focusMs / maxFocus) * 4)) : 0;
          return (
            <button key={day} role="gridcell" className={`pom-day level-${level} ${day === selected ? "selected" : ""} ${day === today ? "today" : ""}`} onClick={() => setSelected(day)}
              aria-label={`${day}: ${entry ? `${entry.sessions} sessions, ${formatDuration(entry.focusMs)} focus` : "no sessions"}`}>
              <span>{Number(day.slice(8))}</span>
              {entry && <small>{formatDuration(entry.focusMs)}</small>}
            </button>
          );
        })}
      </div>
      <h4 className="pom-subhead">{dayLabel(new Date(`${selected}T12:00:00`).getTime())}</h4>
      {chosen.length ? chosen.map((session) => <SessionRow key={session.id} session={session} {...actions} />) : <p className="pom-empty">No sessions on this day.</p>}
    </div>
  );
}

/* ---------- history ---------- */

export function HistoryTab({ sessions, ...actions }: { sessions: SessionRecord[] } & SessionActions) {
  const [kind, setKind] = useState<SessionKind | "all">("all");
  const [status, setStatus] = useState<"all" | "completed" | "interrupted">("all");
  const [query, setQuery] = useState("");
  const list = sessions.filter((session) =>
    (kind === "all" || session.kind === kind) && (status === "all" || session.status === status)
    && `${session.name} ${session.goal ?? ""} ${session.notes ?? ""} ${session.agents.map((agent) => agent.name).join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="pom-history">
      <div className="pom-filters">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, notes or agent" aria-label="Search sessions" />
        <select value={kind} onChange={(event) => setKind(event.target.value as SessionKind | "all")} aria-label="Filter by type">
          <option value="all">All types</option>
          {SESSION_KINDS.map((item) => <option key={item} value={item}>{KIND_LABEL[item]}</option>)}
        </select>
        <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)} aria-label="Filter by status">
          <option value="all">Any status</option><option value="completed">Completed</option><option value="interrupted">Interrupted</option>
        </select>
      </div>
      {list.length ? list.slice(0, 200).map((session) => <SessionRow key={session.id} session={session} showDay {...actions} />) : <p className="pom-empty">{sessions.length ? "No sessions match." : "Finished sessions appear here."}</p>}
    </div>
  );
}

/* ---------- reports ---------- */

export function ReportsTab({ sessions }: { sessions: SessionRecord[] }) {
  const [range, setRange] = useState<ReportRange>("week");
  const [anchor, setAnchor] = useState(() => new Date());
  const report = useMemo(() => buildReport(sessions, range, anchor), [sessions, range, anchor]);
  const maxDay = Math.max(1, ...report.byDay.map((day) => day.focusMs));
  const inRange = sessions.filter((session) => session.startedAt >= report.bounds.from && session.startedAt < report.bounds.to);
  return (
    <div className="pom-reports">
      <div className="pom-nav">
        <div className="pom-segmented" role="tablist" aria-label="Report period">
          {(["day", "week", "month"] as const).map((item) => <button key={item} role="tab" aria-selected={range === item} className={range === item ? "on" : ""} onClick={() => { setRange(item); setAnchor(new Date()); }}>{item === "day" ? "Day" : item === "week" ? "Week" : "Month"}</button>)}
        </div>
        <button aria-label="Previous period" onClick={() => setAnchor(shiftAnchor(range, anchor, -1))}><ChevronLeft size={16} /></button>
        <strong>{rangeBounds(range, anchor).label}</strong>
        <button aria-label="Next period" onClick={() => setAnchor(shiftAnchor(range, anchor, 1))}><ChevronRight size={16} /></button>
      </div>
      <div className="pom-stats">
        <div><small>Focus time</small><strong>{formatDuration(report.focusMs)}</strong></div>
        <div><small>Sessions</small><strong>{report.sessions}</strong></div>
        <div><small>Completed</small><strong>{report.sessions ? `${Math.round(report.completionRate * 100)}%` : "–"}</strong></div>
        <div><small>Average focus</small><strong>{formatDuration(report.averageFocusMs)}</strong></div>
        <div><small>Longest</small><strong>{formatDuration(report.longestFocusMs)}</strong></div>
        <div><small>Streak</small><strong>{report.streak} {report.streak === 1 ? "day" : "days"}</strong></div>
      </div>
      <h4 className="pom-subhead">Focus by day</h4>
      <div className={`pom-bars days-${report.byDay.length}`} role="img" aria-label="Focus minutes per day">
        {report.byDay.map((day) => (
          <div key={day.day} className="pom-bar" title={`${day.day}: ${formatDuration(day.focusMs)}`}>
            <i style={{ height: `${Math.max(day.focusMs ? 4 : 0, (day.focusMs / maxDay) * 100)}%` }} />
            <small>{range === "week" ? new Date(`${day.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" }) : Number(day.day.slice(8))}</small>
          </div>
        ))}
      </div>
      <div className="pom-columns">
        <div>
          <h4 className="pom-subhead">By type</h4>
          {report.byKind.length ? report.byKind.map((item) => <div key={item.kind} className="pom-line"><span className={`pom-kind ${item.kind}`}>{KIND_LABEL[item.kind]}</span><span>{item.sessions} · {formatDuration(item.focusMs)}</span></div>) : <p className="pom-empty">Nothing in this period.</p>}
        </div>
        <div>
          <h4 className="pom-subhead">With agents <small>{report.withAgents} of {report.sessions} sessions</small></h4>
          {report.byAgent.length ? report.byAgent.slice(0, 8).map((item) => <div key={`${item.harness}${item.name}${item.model}`} className="pom-line"><span><Bot size={12} />{item.name}{item.sessionTitle ? <em> “{item.sessionTitle}”</em> : null}{item.model ? <em> {item.model.split("/").pop()}</em> : null}</span><span>{item.sessions} · {formatDuration(item.focusMs)}</span></div>) : <p className="pom-empty">No agents were at work during these sessions.</p>}
        </div>
      </div>
      <div className="pom-actions">
        <button className="pom-secondary" disabled={!inRange.length} onClick={() => downloadCsv(inRange, `pomodoro-${localDay(report.bounds.from)}-${range}.csv`)}><Download size={14} />Export this {range} (CSV)</button>
        <button className="pom-secondary" disabled={!sessions.length} onClick={() => downloadCsv(sessions, "pomodoro-all-sessions.csv")}><Download size={14} />Export everything (CSV)</button>
      </div>
    </div>
  );
}

/* ---------- audio ---------- */

interface AudioTabProps {
  prefs: PomodoroPrefs;
  setPrefs: (update: Partial<PomodoroPrefs>) => void;
  villageMusicOn: boolean;
  soundEnabled: boolean;
  onToggleVillageMusic: () => void;
  library: MusicLibrary | null;
  current: string | null;
  error: string;
  onReload: () => Promise<unknown>;
  onNext: () => void;
  /** A session is running, so its floating clock already hosts the player. */
  runActive?: boolean;
  spotify: SpotifyHook;
  onOpenSpotify: () => void;
}

export function AudioTab({ prefs, setPrefs, villageMusicOn, soundEnabled, onToggleVillageMusic, library, current, error, onReload, onNext, runActive, spotify, onOpenSpotify }: AudioTabProps) {
  const [folder, setFolder] = useState("");
  const [folderError, setFolderError] = useState("");
  const musicUrl = musicLinkForPreset(prefs.musicPreset, prefs.musicLink);
  const link = useMemo(() => (musicUrl ? parseMusicLink(musicUrl) : null), [musicUrl]);
  const nowPlaying = library?.tracks.find((track) => track.id === current)?.name;
  const useFolder = async (dir: string | null) => {
    const result = await setMusicFolder(dir);
    if (result.ok) {
      setFolderError("");
      setFolder("");
      await onReload();
    } else setFolderError(result.error);
  };
  return (
    <div className="pom-audio">
      <div className="pom-toggle-row">
        <div><strong>Village music</strong><small>The background score. Bells, barks, the timekeeper, the choral girl and agent sounds are not affected.</small></div>
        <button role="switch" aria-label="Village music" aria-checked={villageMusicOn} className={`pom-switch ${villageMusicOn ? "on" : ""}`} onClick={onToggleVillageMusic}><i /></button>
      </div>
      {!soundEnabled && <p className="pom-hint">Village sound is off. Enable it in Settings or use the speaker button in the village dock to hear music, phase chimes and announcements.</p>}
      <div className="pom-toggle-row">
        <div><strong>Pomodoro music</strong><small>Plays while a session is running, separately from the village.</small></div>
        <button role="switch" aria-label="Pomodoro music" aria-checked={prefs.musicOn} className={`pom-switch ${prefs.musicOn ? "on" : ""}`} onClick={() => setPrefs({ musicOn: !prefs.musicOn })}><i /></button>
      </div>
      <div className={prefs.musicOn ? "" : "pom-disabled"}>
        <label className="pom-check">
          <input type="checkbox" checked={prefs.musicInBreaks} onChange={(event) => setPrefs({ musicInBreaks: event.target.checked })} />
          <span><strong>Keep playing during breaks</strong><small>Off: music pauses for breaks and resumes with the next focus round.</small></span>
        </label>
        <label className="pom-field">
          <span>Volume</span>
          <input type="range" min="0" max="1" step="0.01" value={prefs.musicVolume} onChange={(event) => setPrefs({ musicVolume: Number(event.target.value) })} aria-label="Pomodoro music volume" />
        </label>
        <div className="pom-field">
          <span>Source</span>
          <div className="pom-chips" role="radiogroup" aria-label="Music source">
            <button role="radio" aria-checked={prefs.musicSource === "folder"} className={prefs.musicSource === "folder" ? "on" : ""} onClick={() => setPrefs({ musicSource: "folder" })}>Local folder</button>
            <button role="radio" aria-checked={prefs.musicSource === "link"} className={prefs.musicSource === "link" ? "on" : ""} onClick={() => setPrefs({ musicSource: "link" })}>YouTube / Spotify link</button>
            <button role="radio" aria-checked={prefs.musicSource === "spotify"} className={prefs.musicSource === "spotify" ? "on" : ""} onClick={() => setPrefs({ musicSource: "spotify" })}>Spotify account</button>
          </div>
        </div>
        {prefs.musicSource === "spotify" ? (
          <div className="pom-folder">
            <SpotifyMini spotify={spotify} onOpen={onOpenSpotify} />
            <div className="pom-input-row">
              <input value={prefs.spotifyContext} onChange={(event) => setPrefs({ spotifyContext: event.target.value })} placeholder="Optional: a Spotify playlist, album or song link to start with" aria-label="Spotify playlist, album or song" />
            </div>
            {prefs.spotifyContext && !spotifyUriFromLink(prefs.spotifyContext) && <p className="pom-error" role="alert">Paste an open.spotify.com link or a spotify: URI for a playlist, album, artist or song.</p>}
            <p className="pom-hint">Plays through the village's own player (or any Spotify device you pick at the lyre) while focus rounds run, and pauses for breaks unless you keep music on. Leave the link empty to carry on with whatever you last played. Controls appear on the floating clock.</p>
          </div>
        ) : prefs.musicSource === "folder" ? (
          <div className="pom-folder">
            <p><FolderOpen size={13} /> <code>{library?.dir ?? "…"}</code></p>
            <p className="pom-hint">{!library ? "Looking for music…" : !library.exists ? "This folder does not exist yet. Create it and add audio files (mp3, m4a, ogg, wav, flac), or choose another folder." : library.tracks.length ? `${library.tracks.length} track${library.tracks.length === 1 ? "" : "s"} found, played in shuffled order.` : "No audio files found in this folder."}</p>
            {nowPlaying && <p className="pom-now">Now playing: {nowPlaying}</p>}
            {error && <p className="pom-error" role="alert">{error}</p>}
            <div className="pom-input-row">
              <input value={folder} onChange={(event) => setFolder(event.target.value)} placeholder="~/Music/focus" aria-label="Music folder path" />
              <button className="pom-secondary" disabled={!folder.trim()} onClick={() => void useFolder(folder)}>Use folder</button>
            </div>
            {folderError && <p className="pom-error" role="alert">{folderError}</p>}
            <div className="pom-actions">
              <button className="pom-secondary" onClick={() => void onReload()}><RefreshCw size={13} />Rescan</button>
              <button className="pom-secondary" disabled={!current} onClick={onNext}><SkipForward size={13} />Next track</button>
              {library?.custom && <button className="pom-secondary" onClick={() => void useFolder(null)}>Use default folder</button>}
            </div>
          </div>
        ) : (
          <div className="pom-folder">
            <label className="pom-field">
              <span>Default playlist</span>
              <select value={prefs.musicPreset} onChange={(event) => setPrefs({ musicPreset: event.target.value as PomodoroMusicPreset, musicSource: "link" })}>
                {POMODORO_MUSIC_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
                <option value="custom">Personal link…</option>
              </select>
            </label>
            <p className="pom-hint">Keyboard shortcut: [ previous · ] next preset (when this source is selected).</p>
            {prefs.musicPreset === "custom" && <div className="pom-input-row">
              <input value={prefs.musicLink} onChange={(event) => {
                const value = event.target.value;
                setPrefs(parseMusicLink(value) ? { musicPreset: "custom", musicLink: value, musicSource: "link", musicOn: true } : { musicPreset: "custom", musicLink: value });
              }} placeholder="https://www.youtube.com/watch?v=… or https://open.spotify.com/playlist/…" aria-label="Music link" />
              {link && <a className="pom-secondary" href={link.openUrl} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} />Open</a>}
            </div>}
            {prefs.musicPreset === "custom" && prefs.musicLink && !link && <p className="pom-error" role="alert">Paste a YouTube video or playlist link, or a Spotify track, album, playlist or podcast link.</p>}
            {link && runActive && <p className="pom-hint">Playing from the floating clock above the church while this session runs.</p>}
            {link && !runActive && (
              <>
                <p className="pom-hint">{link.provider === "youtube" ? "This link will start playing in the background when you start a session." : "Spotify cannot start by itself. Press play in the player once the session begins."}</p>
                <iframe className="pom-embed" title="Focus music" src={link.embedUrl} allow="autoplay; encrypted-media" loading="lazy" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
                <p className="pom-hint">This is only a preview. During a session the player runs with the floating clock, so closing this panel does not stop it.</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
