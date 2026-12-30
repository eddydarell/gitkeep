import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity as ActivityIcon, AlertTriangle, Archive, ArrowUpRight, BookOpen, Brain, Check, ChevronDown, ClipboardList, Cog,
  Coins, Eye, EyeOff, GitBranch, GitFork, Globe, Hammer, History, ListChecks, ListFilter, LocateFixed, Map, MessageSquare, Moon,
  MousePointer2, Moon as MoonIcon, MoonStar, PenLine, Plus, Radio, RefreshCw, Search, Settings2, Shield, ShieldAlert, Sparkles,
  CloudRain, Film, Snowflake, Sun, SunMedium, Swords, Terminal, Users, Volume2, VolumeX, X,
  Music2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Phase, SceneHandle, SceneMode, ThreatKind, WeatherMode, WildlifeTrigger } from "./scene/VillageScene";
import "./components/CommandPalette.css";
import "./components/TodayPanel.css";
import { CelebrationToasts, TrophyPanel } from "./components/TrophyPanel";
import { Trophy as TrophyIcon } from "lucide-react";
import { fetchStats, reportSceneEvent, type Celebration, type StatsMessage, type StatsPayload } from "./stats";
import { useSpotify } from "./useSpotify";
import { useLyrics } from "./useLyrics";
import { lyricsFrequency, type LyricsFrequency } from "./lyricsSchedule";
import { usePomodoroSpotify } from "./usePomodoroSpotify";
import { demoBallad, fetchBallad, markBalladPerformed } from "./ballad";
import { usePrDashboard } from "./usePrDashboard";
import { prSeenStorageKey } from "./prSeen";
import { useSignals } from "./useSignals";
import { useIntegrations } from "./useIntegrations";
import type { SettingsTab } from "./components/SettingsWindow";
import { actionableSignals } from "./signalTypes";
import { HudPanel } from "./components/HudPanel";
import { PomodoroLauncher } from "./components/PomodoroLauncher";
import type { PomodoroTabId } from "./components/PomodoroPanel";
import { PomodoroFloat } from "./components/PomodoroFloat";
const GitTreePanel = lazy(() => import("./components/GitTreePanel").then((module) => ({ default: module.GitTreePanel })));
const BalladPanel = lazy(() => import("./components/BalladPanel").then((module) => ({ default: module.BalladPanel })));
const SpotifyPanel = lazy(() => import("./components/SpotifyPanel").then((module) => ({ default: module.SpotifyPanel })));
const AlbumPreview = lazy(() => import("./components/AlbumPreview").then((module) => ({ default: module.AlbumPreview })));
const WeatherStationFloat = lazy(() => import("./components/WeatherStationFloat").then((module) => ({ default: module.WeatherStationFloat })));
const QuestBoard = lazy(() => import("./components/QuestBoard").then((module) => ({ default: module.QuestBoard })));
const PrPanel = lazy(() => import("./components/PrPanel").then((module) => ({ default: module.PrPanel })));
const WorkBoard = lazy(() => import("./components/WorkBoard").then((module) => ({ default: module.WorkBoard })));
const Connector = lazy(() => import("./components/WorkBoard").then((module) => ({ default: module.Connector })));
const ConnectorGuide = lazy(() => import("./components/ConnectorGuide").then((module) => ({ default: module.ConnectorGuide })));
const SettingsWindow = lazy(() => import("./components/SettingsWindow").then((module) => ({ default: module.SettingsWindow })));
const IntegrationSettings = lazy(() => import("./components/IntegrationSettings").then((module) => ({ default: module.IntegrationSettings })));
const HeraldPanel = lazy(() => import("./components/HeraldPanel").then((module) => ({ default: module.HeraldPanel })));
const PomodoroSettings = lazy(() => import("./components/PomodoroSettings").then((module) => ({ default: module.PomodoroSettings })));
const AudioTab = lazy(() => import("./components/PomodoroTabs").then((module) => ({ default: module.AudioTab })));
const PomodoroPanel = lazy(() => import("./components/PomodoroPanel").then((module) => ({ default: module.PomodoroPanel })));
const ChronosChat = lazy(() => import("./components/ChronosChat").then((module) => ({ default: module.ChronosChat })));
const GravePanel = lazy(() => import("./components/GravePanel").then((module) => ({ default: module.GravePanel })));
const ChronicleDetail = lazy(() => import("./components/ChronicleDetail").then((module) => ({ default: module.ChronicleDetail })));
const CommandPalette = lazy(() => import("./components/CommandPalette").then((module) => ({ default: module.CommandPalette })));
const TodayPanel = lazy(() => import("./components/TodayPanel").then((module) => ({ default: module.TodayPanel })));
const AttributionsModal = lazy(() => import("./components/AttributionsModal").then((module) => ({ default: module.AttributionsModal })));
const UnitSettings = lazy(() => import("./components/UnitSettings").then((module) => ({ default: module.UnitSettings })));
const QuestDefaultsSettings = lazy(() => import("./components/QuestDefaultsSettings").then((module) => ({ default: module.QuestDefaultsSettings })));
const HarnessSettings = lazy(() => import("./components/HarnessSettings").then((module) => ({ default: module.HarnessSettings })));
const OllamaSettings = lazy(() => import("./components/OllamaSettings").then((module) => ({ default: module.OllamaSettings })));
import type { Command } from "./commandPalette";
import type { GraveRecord } from "./scene/world/graveRecords";
import { usePomodoro } from "./usePomodoro";
import { usePomodoroMusic } from "./usePomodoroMusic";
import { cycleMusicPreset, KIND_LABEL, currentStep, formatClock, isRunning, remainingMs, type Announcement, type PomodoroPhase, type PomodoroRun } from "./pomodoro";
import type { StartOptions } from "./usePomodoro";
import { HARNESS_LABELS } from "./harness";
import { Heart as HeartIcon } from "lucide-react";
import { CostPanel } from "./components/CostPanel";
import { PermissionPanel } from "./components/PermissionPanel";
import { QuestionPanel, type QuestionAnswer } from "./components/QuestionPanel";
import { useQuality } from "./useQuality";
import { QUALITY_LABELS, type QualityProfile } from "./quality";
import { villageAudio } from "./scene/VillageAudio";
import { useRealWeather } from "./useRealWeather";
import { WEATHER_KIND_LABEL, weatherStatusLabel } from "./weather";
import { useAttentionAlerts } from "./useAttentionAlerts";
import { visibleInVillage, agentActivity } from "./scene/Behavior";
import { ACTIVITY_LABEL } from "./scene/agents/poses";
import { agentCountLabel, formatDelta, formatTokens, formatUsd, rollup, shortModel, totalTokens } from "./format";
import { DEMO_FACTS, SANTA_LINES, chatterLines, pickLine, type ChatterInput } from "./chatter";
import type { Agent, AgentActivity, ChronicleEntry, RepoFacts, Snapshot, UsageSummary, Village } from "./types";
import { realmName, universalAgents } from "./universal";

const DEMO_VILLAGE: Village = {
  id: "demo-village",
  name: "The Emberfall Repository",
  path: "/demo/emberfall",
  branch: "main",
  remote: "github.com/gitkeep/emberfall",
  dirty: false,
  demo: true,
};

const MODEL = { providerID: "demo", id: "demo-sonnet" };
const DEMO_AGENTS: Agent[] = [
  { id: "demo-ori", name: "Orion", role: "Orchestrator", state: "thinking", activity: "thinking", sessionId: "demo-main", kind: "agent", color: "#d4ad62", model: MODEL },
  { id: "demo-vale", name: "Valen", role: "Security reviewer", state: "working", activity: "reading", toolName: "read", sessionId: "demo-review", kind: "agent", color: "#7892a4", model: MODEL },
  { id: "demo-pip", name: "Pip", role: "Research scribe", state: "idle", sessionId: "demo-docs", kind: "agent", color: "#b88858", model: MODEL },
  { id: "npc-mara", name: "Mara", role: "Village baker", state: "idle", sessionId: "npc-mara", kind: "villager", color: "#ba775d", routine: "Preparing the morning bread" },
  { id: "npc-eli", name: "Eli", role: "Town herbalist", state: "idle", sessionId: "npc-eli", kind: "villager", color: "#78916d", routine: "Gathering herbs by the garden" },
  { id: "npc-rowan", name: "Rowan", role: "Village courier", state: "idle", sessionId: "npc-rowan", kind: "villager", color: "#77859a", routine: "Walking the market lane" },
  { id: "npc-ada", name: "Ada", role: "Village gardener", state: "idle", sessionId: "npc-ada", kind: "villager", color: "#a77a61", routine: "Tending the square's flower beds" },
];
const DEMO_APPRENTICE: Agent = {
  id: "demo-apprentice", name: "Spark", role: "Apprentice", state: "working", activity: "reading", toolName: "grep",
  sessionId: "demo-child", parentSessionId: "demo-main", kind: "agent", color: "#ff9fd0", model: MODEL,
};

interface DemoStep { agent: number; state: Agent["state"]; activity?: AgentActivity; tool?: string; summon?: boolean }
const DEMO_STEPS: DemoStep[] = [
  { agent: 0, state: "thinking", activity: "thinking" },
  { agent: 1, state: "working", activity: "reading", tool: "read" },
  { agent: 0, state: "working", activity: "subagent", tool: "task", summon: true },
  { agent: 2, state: "working", activity: "writing" },
  { agent: 1, state: "working", activity: "editing", tool: "edit" },
  { agent: 0, state: "working", activity: "skill", tool: "skill" },
  { agent: 2, state: "working", activity: "web", tool: "webfetch" },
  { agent: 1, state: "working", activity: "shell", tool: "bash" },
  { agent: 0, state: "working", activity: "todo", tool: "todowrite" },
  { agent: 2, state: "working", activity: "compacting" },
  { agent: 1, state: "attention", activity: "permission" },
  { agent: 1, state: "working", activity: "editing", tool: "write" },
  { agent: 0, state: "idle" },
  { agent: 2, state: "idle" },
];

const DEMO_CHRONICLE: ChronicleEntry[] = [
  { id: "d1", at: new Date(Date.now() - 75000).toISOString(), agentName: "Orion", state: "thinking", activity: "thinking", villageId: DEMO_VILLAGE.id, summary: "Orion began a new session" },
  { id: "d2", at: new Date(Date.now() - 51000).toISOString(), agentName: "Valen", state: "working", activity: "reading", toolName: "read", villageId: DEMO_VILLAGE.id, summary: "Valen started a review" },
  { id: "d3", at: new Date(Date.now() - 22000).toISOString(), agentName: "Pip", state: "idle", activity: "idle", villageId: DEMO_VILLAGE.id, summary: "Pip finished a research step" },
];

const API = "/api";
const PANEL_KEY = "gitkeep-panels";
const readVolume = (key: string, fallback: number) => {
  if (typeof window === "undefined") return fallback;
  const raw = window.localStorage.getItem(key);
  const value = Number(raw);
  return raw !== null && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
};
const CHRISTMAS_KEY = "gitkeep-christmas";
const VILLAGE_MUSIC_KEY = "gitkeep-village-music";
const WEATHER_KEY = "gitkeep-weather";
const REALM_KEY = "gitkeep-realm";
const SPEED_KEY = "gitkeep-playback-speed";
const PLAYBACK_SPEEDS = [0.5, 1, 2, 4];
const WEATHER_ORDER: WeatherMode[] = ["clear", "rain", "auto", "live"];
const WEATHER_LABEL: Record<WeatherMode, string> = { clear: "Clear", rain: "Rain", auto: "Showers", live: "Live" };
const THREAT_BANNER: Record<ThreatKind, string> = {
  bear: "A bear is in the village",
  dragon: "A dragon attacks the village",
  boar: "A thorn boar charges through the rain",
  colossus: "A root colossus rises in the storm",
  wolf: "A wolf pack hunts through the night",
};
const ENCOUNTERS: Array<{ trigger: WildlifeTrigger; label: string; hostile?: boolean; festive?: boolean; rainy?: boolean; night?: boolean; anyWeather?: boolean }> = [
  { trigger: "attacker", label: "Attacker", hostile: true, anyWeather: true },
  { trigger: "bear", label: "Bear", hostile: true },
  { trigger: "dragon", label: "Dragon", hostile: true },
  { trigger: "wolves", label: "Wolf pack", hostile: true, night: true },
  { trigger: "boar", label: "Thorn boar", hostile: true, rainy: true },
  { trigger: "colossus", label: "Root colossus", hostile: true, rainy: true },
  { trigger: "rabbits", label: "Hares" },
  { trigger: "rats", label: "Rats" },
  { trigger: "santa", label: "Santa", festive: true },
  { trigger: "sleigh", label: "Sleigh", festive: true },
];
const ACTIVITY_ICONS: Record<AgentActivity, LucideIcon> = {
  idle: MoonIcon, thinking: Brain, writing: PenLine, reading: BookOpen, editing: Hammer, shell: Terminal, web: Globe,
  todo: ListChecks, skill: Sparkles, subagent: GitFork, compacting: Archive, working: Cog, permission: ShieldAlert, sleeping: MoonIcon,
};

interface PanelState { agents: boolean; chronicle: boolean; dock: boolean; hidden: boolean }
const DEFAULT_PANELS: PanelState = { agents: true, chronicle: true, dock: true, hidden: false };

/** A session title that is ellipsized when too long and scrolls sideways while its row is hovered or focused. */
function SessionTitle({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null);
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const overflow = el.scrollWidth - el.clientWidth;
    el.style.setProperty("--shift", `${Math.max(0, overflow + 4)}px`);
    el.style.setProperty("--scroll-time", `${Math.max(3, (overflow + 4) / 25 + 2).toFixed(1)}s`);
    el.dataset.overflow = overflow > 1 ? "true" : "false";
  };
  return <small ref={ref} className="agent-session" title={text} onMouseEnter={measure} onFocus={measure}>{text}</small>;
}

function loadPanels(): PanelState {
  try {
    return { ...DEFAULT_PANELS, ...(JSON.parse(window.localStorage.getItem(PANEL_KEY) ?? "{}") as Partial<PanelState>) };
  } catch {
    return DEFAULT_PANELS;
  }
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

const ACTIVITY_PHRASE: Record<AgentActivity, string> = {
  idle: "is resting", thinking: "is thinking", writing: "is writing a reply", reading: "is reading the codebase",
  editing: "is editing code", shell: "is running a command", web: "is browsing the web", todo: "is updating the plan",
  skill: "is casting a skill", subagent: "is summoning an apprentice", compacting: "is tidying its memory",
  working: "is working", permission: "is waiting for your approval", sleeping: "is sleeping while its apprentices work",
};

/** Uses neutral activity for metadata-only entries and labels recorded details. */
function describeEntry(entry: ChronicleEntry) {
  if (entry.content) return entry.summary;
  if (entry.activity && /tool|text|reasoning|step|skill|compaction|shell|permission|retry/i.test(entry.summary)) {
    const outcome = /tool success/i.test(entry.summary) ? "finished a tool call" : /tool failed/i.test(entry.summary) ? "had a tool call fail" : ACTIVITY_PHRASE[entry.activity];
    return `${entry.agentName} ${outcome}`;
  }
  return entry.summary;
}

function stateLabel(state: string) {
  return ({ thinking: "Thinking", working: "At work", idle: "Idle", attention: "Needs attention", complete: "Complete" } as Record<string, string>)[state] ?? state;
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneHandle | null>(null);
  const quality = useQuality();
  const prEventRef = useRef<(message: { type?: string }) => void>(() => undefined);
  const signalEventRef = useRef<(message: { type?: string; payload?: unknown }) => void>(() => undefined);
  const integrationEventRef = useRef<(message: { type?: string; payload?: unknown }) => void>(() => undefined);
  const [showWorkBoard, setShowWorkBoard] = useState(false);
  const [showPrs, setShowPrs] = useState(false);
  const [showHerald, setShowHerald] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [demoAgents, setDemoAgents] = useState(DEMO_AGENTS);
  const [demoApprentice, setDemoApprentice] = useState(false);
  const [demoChronicle, setDemoChronicle] = useState(DEMO_CHRONICLE);
  const [demoResetVersion, setDemoResetVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chronicleSelection, setChronicleSelection] = useState<ChronicleEntry | null>(null);
  const [activeVillageId, setActiveVillageId] = useState<string | null>(() => (typeof window === "undefined" ? null : window.localStorage.getItem(REALM_KEY)));
  const [changingUniversal, setChangingUniversal] = useState(false);
  const [mode, setMode] = useState<SceneMode>("overview");
  const [showSetup, setShowSetup] = useState(false);
  const [showAttributions, setShowAttributions] = useState(false);
  const [clock, setClock] = useState<{ label: string; phase: Phase } | null>(null);
  const [repoPath, setRepoPath] = useState("");
  const [search, setSearch] = useState("");
  const [eventFilter, setEventFilter] = useState<"all" | "working" | "attention" | "complete">("all");
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [sceneReady, setSceneReady] = useState(false);
  const [sceneEnabled, setSceneEnabled] = useState(() => window.localStorage.getItem("gitkeep-scene-enabled") !== "off");
  const [sceneFailed, setSceneFailed] = useState(false);
  const [error, setError] = useState("");
  const [playbackSpeed, setPlaybackSpeed] = useState(() => {
    const saved = typeof window === "undefined" ? 1 : Number(window.localStorage.getItem(SPEED_KEY));
    return PLAYBACK_SPEEDS.includes(saved) ? saved : 1;
  });
  const [showQuestBoard, setShowQuestBoard] = useState(false);
  const [showCommands, setShowCommands] = useState(false);
  const [showToday, setShowToday] = useState(false);
  const [showTrophies, setShowTrophies] = useState(false);
  const [showPomodoro, setShowPomodoro] = useState(false);
  const [showChronos, setShowChronos] = useState(false);
  const [pomodoroInitialTab, setPomodoroInitialTab] = useState<PomodoroTabId>("timer");
  const [chronosBubble, setChronosBubble] = useState<{ id: number; text: string } | null>(null);
  const pomodoroRunRef = useRef<PomodoroRun | null>(null);
  const chronosBubbleId = useRef(0);
  const chronosBubbleTimer = useRef<number | null>(null);
  const [grave, setGrave] = useState<GraveRecord | null>(null);
  const [floatOpen, setFloatOpen] = useState(false);
  const [cinematic, setCinematic] = useState(false);
  const cinematicRef = useRef(false);
  const hudWasHidden = useRef(false);
  const cinematicByPomodoro = useRef(false);
  const exitCinematicRef = useRef<() => void>(() => undefined);
  const quickStartRef = useRef<() => void>(() => undefined);
  const [villageMusicOn, setVillageMusicOn] = useState(() => typeof window === "undefined" || window.localStorage.getItem(VILLAGE_MUSIC_KEY) !== "off");
  const [spotifyLyrics, setSpotifyLyrics] = useState<LyricsFrequency>(() => lyricsFrequency(typeof window === "undefined" ? null : window.localStorage.getItem("gitkeep-spotify-lyrics")));
  const [stats, setStats] = useState<StatsPayload | null>(null);
  const [celebrations, setCelebrations] = useState<Celebration[]>([]);
  const celebrationId = useRef(0);
  const [balladModel, setBalladModel] = useState<string | undefined>(undefined);
  const [showGitTree, setShowGitTree] = useState(false);
  const [showBallad, setShowBallad] = useState(false);
  const [showSpotify, setShowSpotify] = useState(false);
  const [showAlbum, setShowAlbum] = useState(false);
  const [weatherStationOpen, setWeatherStationOpen] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("spotify") === "open") {
      setShowSpotify(true);
      url.searchParams.delete("spotify");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      return;
    }
    if (url.searchParams.get("integrations") !== "open") return;
    setSettingsTab("integrations");
    setShowSetup(true);
    url.searchParams.delete("integrations");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  const [worldThreat, setWorldThreat] = useState<ThreatKind | null>(null);
  const [showEncounters, setShowEncounters] = useState(false);
  const encounterButtonRef = useRef<HTMLButtonElement>(null);
  const [encounterAnchor, setEncounterAnchor] = useState<{ left: number; bottom: number; maxHeight: number } | null>(null);
  const placeEncounterMenu = useCallback(() => {
    const rect = encounterButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setEncounterAnchor({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 168)), bottom: window.innerHeight - rect.top + 8, maxHeight: Math.max(120, rect.top - 16) });
  }, []);
  useEffect(() => {
    if (!showEncounters) return undefined;
    placeEncounterMenu();
    window.addEventListener("resize", placeEncounterMenu);
    return () => window.removeEventListener("resize", placeEncounterMenu);
  }, [showEncounters, placeEncounterMenu]);
  const [panels, setPanels] = useState<PanelState>(loadPanels);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof window !== "undefined" && window.localStorage.getItem("gitkeep-theme") === "light" ? "light" : "dark",
  );
  const [phase, setPhase] = useState<Phase>("day");
  const [christmas, setChristmas] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(CHRISTMAS_KEY) === "on");
  const [weather, setWeather] = useState<WeatherMode>(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(WEATHER_KEY) : null;
    return saved === "rain" || saved === "auto" || saved === "live" ? saved : "clear";
  });
  const realWeather = useRealWeather(weather === "live");
  const [weatherSearch, setWeatherSearch] = useState("");
  const [peaceful, setPeaceful] = useState(() => typeof window !== "undefined" && window.localStorage.getItem("gitkeep-peaceful") === "on");
  const [raining, setRaining] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [musicVolume, setMusicVolume] = useState(() => readVolume("gitkeep-music-volume", 0.7));
  const [sfxVolume, setSfxVolume] = useState(() => readVolume("gitkeep-sfx-volume", 0.8));
  const [wildlifeEncounterStatus, setWildlifeEncounterStatus] = useState("");
  const lastSoundEvent = useRef<string | null>(null);
  const [facts, setFacts] = useState<RepoFacts | null>(null);
  const [chronicleContentEnabled, setChronicleContentEnabled] = useState(() => window.localStorage.getItem("gitkeep-chronicle-content") !== "off");
  const [chronicleRetentionDays, setChronicleRetentionDays] = useState(() => window.localStorage.getItem("gitkeep-chronicle-retention-days") ?? "unlimited");
  const [privacySaving, setPrivacySaving] = useState(false);
  const [privacyError, setPrivacyError] = useState("");
  const chatterRef = useRef<ChatterInput | null>(null);
  const lastChatter = useRef<string | undefined>(undefined);

  const savePrivacySetting = async (key: "gitkeep-chronicle-content" | "gitkeep-chronicle-retention-days", value: string) => {
    setPrivacySaving(true);
    setPrivacyError("");
    try {
      const response = await fetch(`${API}/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ settings: { [key]: value } }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not save privacy setting");
      window.localStorage.setItem(key, value);
      if (key === "gitkeep-chronicle-content") setChronicleContentEnabled(value !== "off");
      else setChronicleRetentionDays(value);
    } catch (error) {
      setPrivacyError(error instanceof Error ? error.message : "Could not save privacy setting");
    } finally {
      setPrivacySaving(false);
    }
  };

  const clearChronicle = async () => {
    if (!window.confirm("Permanently delete all saved Chronicle activity? This cannot be undone.")) return;
    setPrivacySaving(true);
    setPrivacyError("");
    try {
      const response = await fetch(`${API}/chronicle/clear`, { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not clear Chronicle history");
      await loadSnapshot();
    } catch (error) {
      setPrivacyError(error instanceof Error ? error.message : "Could not clear Chronicle history");
    } finally {
      setPrivacySaving(false);
    }
  };

  useEffect(() => {
    void fetch(`${API}/ballad-settings`).then((response) => response.json()).then((body) => setBalladModel(body.model ?? undefined)).catch(() => undefined);
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const response = await fetch(`${API}/snapshot`);
      if (!response.ok) throw new Error("Could not load Gitkeep status");
      setSnapshot((await response.json()) as Snapshot);
      setError("");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Bridge unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  const celebrate = useCallback((item: Omit<Celebration, "id">) => {
    const id = ++celebrationId.current;
    setCelebrations((current) => [...current, { ...item, id }].slice(-3));
    window.setTimeout(() => setCelebrations((current) => current.filter((entry) => entry.id !== id)), 6500);
  }, []);

  const handleStatsMessage = useCallback((message: StatsMessage) => {
    if (message.type === "stats") setStats(message.stats);
    else if (message.type === "trophy.unlocked") {
      celebrate({ kind: "trophy", title: `${message.trophy.name}: ${message.tier} trophy`, detail: message.trophy.description, tier: message.tier });
      villageAudio.playSfx("bell", 1);
    } else if (message.type === "level.up") {
      if (message.realmId !== selectedVillageRef.current.id) return;
      celebrate({ kind: "level", title: `Level ${message.level}!`, detail: message.unlocks.map((unlock) => unlock.label).join(" · ") || "The realm grows stronger" });
      villageAudio.play("complete");
    }
  }, [celebrate]);

  useEffect(() => {
    void loadSnapshot();
    void fetchStats().then((payload) => { if (payload) setStats(payload); });
    const events = new EventSource(`${API}/events`);
    events.onmessage = (message) => {
      const update = JSON.parse(message.data) as { type: string; snapshot?: Snapshot; entry?: ChronicleEntry; message?: string };
      if (update.snapshot) setSnapshot(update.snapshot);
      if (update.type === "dispatch.error") setError(update.message ?? "OpenCode could not start the quest prompt.");
      if (update.entry) {
        setSnapshot((current) => current ? { ...current, chronicle: [update.entry!, ...current.chronicle].slice(0, 500) } : current);
      }
      if (update.type === "reconnected") void loadSnapshot();
      if (update.type === "pr.seen") window.dispatchEvent(new CustomEvent("gitkeep-pr-seen", { detail: (update as { payload?: unknown }).payload }));
      prEventRef.current(update);
      signalEventRef.current(update as { type?: string; payload?: unknown });
      integrationEventRef.current(update as { type?: string; payload?: unknown });
      handleStatsMessage(update as unknown as StatsMessage);
    };
    events.onerror = () => setError("Bridge reconnecting…");
    const poll = window.setInterval(() => void loadSnapshot(), 30000);
    return () => {
      events.close();
      window.clearInterval(poll);
    };
  }, [loadSnapshot, handleStatsMessage]);

  const modeIsDemo = snapshot?.mode !== "live";
  const villages = useMemo(() => [DEMO_VILLAGE, ...(snapshot?.villages ?? []).filter((village) => !village.demo)], [snapshot?.villages]);
  const selectedVillage = modeIsDemo ? DEMO_VILLAGE : villages.find((v) => v.id === activeVillageId) ?? villages.find((v) => v.demo) ?? villages[0] ?? DEMO_VILLAGE;
  const selectedVillageRef = useRef(selectedVillage);
  selectedVillageRef.current = selectedVillage;
  const isDemoVillage = modeIsDemo || selectedVillage.demo === true;
  const spotify = useSpotify(!isDemoVillage);
  const universalMode = snapshot?.universalMode === true;
  const prs = usePrDashboard({ demo: isDemoVillage, resetVersion: demoResetVersion, onAnnounce: (list) => sceneRef.current?.announcePrs(list) });
  prEventRef.current = prs.handleEvent;
  const signals = useSignals({ demo: isDemoVillage, resetVersion: demoResetVersion, onAnnounce: (text) => sceneRef.current?.announceWork(text) });
  signalEventRef.current = signals.handleEvent;
  const integrations = useIntegrations({ demo: isDemoVillage, onAnnounce: (text) => sceneRef.current?.announceHerald(text) });
  integrationEventRef.current = integrations.handleEvent;
  const selectVillage = async (id: string) => {
    const enteringDemo = id === DEMO_VILLAGE.id;
    const targetMode = enteringDemo ? "demo" : "live";
    if (snapshot?.mode !== targetMode) {
      try {
        const response = await fetch(`${API}/${enteringDemo ? "demo" : "live"}`, { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
        const body = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Could not change the workspace mode");
        await loadSnapshot();
      } catch (issue) {
        setError(issue instanceof Error ? issue.message : "Could not change the workspace mode");
        return;
      }
    }
    setActiveVillageId(id);
    setSelectedId(null);
    setMode("overview");
  };
  const resetDemo = async () => {
    try {
      const response = await fetch(`${API}/demo/reset`, { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not reset demo data");
      setActiveVillageId(DEMO_VILLAGE.id);
      setSelectedId(null);
      setDemoAgents(DEMO_AGENTS);
      setDemoApprentice(false);
      setDemoChronicle(DEMO_CHRONICLE);
      try { window.localStorage.removeItem(prSeenStorageKey(undefined, true)); } catch { /* The server reset still clears demo marks. */ }
      setDemoResetVersion((version) => version + 1);
      setError("");
      await loadSnapshot();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not reset demo data");
    }
  };
  const workCount = useMemo(() => actionableSignals(signals.board.signals).length, [signals.board.signals]);
  const workHasIssues = signals.board.problems.length > 0 || signals.board.connectors.some((connector) => connector.enabled && !["connected", "connecting"].includes(connector.state));
  useEffect(() => { sceneRef.current?.setPrDashboard(prs.dashboard); }, [prs.dashboard, sceneReady]);
  const agents = useMemo(() => {
    if (!universalMode && (modeIsDemo || selectedVillage.demo)) {
      const demo = [...demoAgents, ...(demoApprentice ? [DEMO_APPRENTICE] : [])];
      return demo.filter((agent) => visibleInVillage(agent, demo));
    }
    const allAgents = snapshot?.agents ?? [];
    const scoped = allAgents.filter((agent) => agent.villageId === selectedVillage.id || (!agent.villageId && agent.location === selectedVillage.path));
    const monitored = universalMode
      ? universalAgents(allAgents, villages, selectedVillage.id)
      : scoped.filter((agent) => visibleInVillage(agent, scoped));
    const residents = DEMO_AGENTS.filter((agent) => agent.kind === "villager").map((agent) => ({
      ...agent,
      id: `${selectedVillage.id}-${agent.id}`,
      sessionId: `local-${selectedVillage.id}-${agent.id}`,
      villageId: selectedVillage.id,
    }));
    return [...monitored, ...residents];
  }, [demoAgents, demoApprentice, modeIsDemo, selectedVillage, snapshot?.agents, universalMode, villages]);
  const chronicle = useMemo(() => {
    if (universalMode) return snapshot?.chronicle ?? [];
    if (modeIsDemo || selectedVillage.demo) return demoChronicle;
    return (snapshot?.chronicle ?? []).filter((entry) => entry.villageId === selectedVillage.id);
  }, [demoChronicle, modeIsDemo, selectedVillage, snapshot?.chronicle, universalMode]);
  const party = useMemo(() => agents.filter((agent) => agent.kind === "agent"), [agents]);
  const pomodoroPrefsRef = useRef<{ notifications: boolean } | null>(null);
  const pomodoro = usePomodoro({
    agents: isDemoVillage && !universalMode ? [] : party,
    realm: { id: selectedVillage.id, name: selectedVillage.name },
    onAnnounce: (announcement: Announcement, phase: PomodoroPhase | "done") => {
      sceneRef.current?.announcePomodoro(announcement.text, announcement.tone);
      villageAudio.play(phase === "focus" ? "focus" : phase === "done" ? "finish" : "rest");
      if (pomodoroPrefsRef.current?.notifications && document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification("Pomodoro", { body: announcement.text, silent: true });
      }
    },
    onSaved: (record) => {
      if (record.status === "completed") celebrate({ kind: "level", title: `${record.name} complete`, detail: `${Math.round(record.focusMs / 60000)} minutes of focus${record.agents.length ? ` · ${record.agents.length} agent${record.agents.length === 1 ? "" : "s"} recorded` : ""}` });
    },
  });
  pomodoroPrefsRef.current = pomodoro.prefs;
  const pomodoroRun = pomodoro.run && !pomodoro.run.finished ? pomodoro.run : null;
  pomodoroRunRef.current = pomodoroRun;
  useEffect(() => {
    if (pomodoroRun) return;
    if (chronosBubbleTimer.current !== null) window.clearTimeout(chronosBubbleTimer.current);
    chronosBubbleTimer.current = null;
    setChronosBubble(null);
  }, [pomodoroRun]);
  const pomodoroPhase = pomodoroRun ? currentStep(pomodoroRun).phase : null;
  const pomodoroTitle = pomodoroRun && pomodoroPhase ? `${pomodoroPhase === "focus" ? "● " : "○ "}${formatClock(remainingMs(pomodoroRun, pomodoro.now))} · ` : "";
  const pomodoroMusic = usePomodoroMusic({
    enabled: pomodoro.prefs.musicOn,
    source: pomodoro.prefs.musicSource,
    playing: Boolean(pomodoroRun && isRunning(pomodoroRun) && (pomodoroPhase === "focus" || pomodoro.prefs.musicInBreaks)),
    volume: pomodoro.prefs.musicVolume,
  });
  const focusMusicPlaying = pomodoro.prefs.musicOn && Boolean(pomodoroRun && isRunning(pomodoroRun) && (pomodoroPhase === "focus" || pomodoro.prefs.musicInBreaks));
  useEffect(() => { villageAudio.setFocusMusic(focusMusicPlaying); }, [focusMusicPlaying]);
  usePomodoroSpotify({
    enabled: pomodoro.prefs.musicOn && spotify.enabled,
    source: pomodoro.prefs.musicSource,
    playing: Boolean(pomodoroRun && isRunning(pomodoroRun) && (pomodoroPhase === "focus" || pomodoro.prefs.musicInBreaks)),
    volume: pomodoro.prefs.musicVolume,
    context: pomodoro.prefs.spotifyContext,
    sessionId: pomodoroRun?.id ?? null,
    spotify,
  });
  const selectedAgent = agents.find((agent) => agent.id === selectedId);
  const costs = useMemo(() => rollup(agents), [agents]);
  const usage: UsageSummary | undefined = useMemo(() => {
    if (universalMode || !(modeIsDemo || selectedVillage.demo)) return snapshot?.usage;
    return {
      today: { tokens: costs.tokens, reportedUsd: costs.reportedUsd, estimatedUsd: costs.estimatedUsd },
      allTime: { tokens: costs.tokens, reportedUsd: costs.reportedUsd, estimatedUsd: costs.estimatedUsd },
      unpricedModels: [],
    };
  }, [costs, modeIsDemo, selectedVillage.demo, snapshot?.usage, universalMode]);
  const globalAttention = (snapshot?.agents ?? []).filter((agent) => agent.state === "attention");
  useAttentionAlerts(modeIsDemo ? [] : snapshot?.agents ?? [], () => villageAudio.playSfx("bell"));
  const latestFailure = chronicle.findIndex((entry) => /execution failed|tool failed/i.test(entry.summary));
  const latestSuccess = chronicle.findIndex((entry) => /execution succeeded|tool success/i.test(entry.summary));
  const underAttack = !peaceful && (worldThreat !== null || (latestFailure >= 0 && (latestSuccess < 0 || latestFailure < latestSuccess)));
  const canTriggerEncounters = Boolean(selectedVillage.demo) || (universalMode ? party.every((agent) => agent.villageId !== selectedVillage.id) : party.length === 0);
  const attentionCount = agents.filter((agent) => agent.state === "attention").length;
  const workingCount = party.filter((agent) => agent.state === "working").length;

  chatterRef.current = { village: selectedVillage, facts: selectedVillage.demo ? DEMO_FACTS : facts, agents, usage };

  useEffect(() => {
    setFacts(null);
    if (selectedVillage.demo) return;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch(`${API}/repositories/${encodeURIComponent(selectedVillage.id)}/facts`);
        if (!response.ok) return;
        const body = (await response.json()) as { facts: RepoFacts | null };
        if (!cancelled) setFacts(body.facts);
      } catch {
        // Chatter falls back to what the snapshot already knows.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedVillage.demo, selectedVillage.id]);

  useEffect(() => {
    if (!selectedVillage.demo || universalMode) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      const step = DEMO_STEPS[tick % DEMO_STEPS.length];
      const sequence = tick;
      tick += 1;
      const agent = DEMO_AGENTS[step.agent];
      const at = Date.now();
      const event: ChronicleEntry = {
        id: `demo-${sequence}`,
        at: new Date(at).toISOString(),
        sessionId: agent.sessionId,
        agentName: agent.name,
        state: step.state,
        activity: step.activity,
        toolName: step.tool,
        villageId: DEMO_VILLAGE.id,
        summary: step.state === "working" ? `${agent.name} is ${ACTIVITY_LABEL[step.activity ?? "working"].toLowerCase()}` : step.state === "thinking" ? `${agent.name} is considering the next step` : step.state === "attention" ? `${agent.name} is asking for permission` : `${agent.name} completed a step`,
      };
      setDemoAgents((current) => current.map((item) => {
        if (item.id !== agent.id) return item;
        const spent = step.state === "working" || step.state === "thinking";
        const tokens = item.tokens ?? { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
        const grown = spent ? {
          input: tokens.input + 3000,
          output: tokens.output + 400,
          reasoning: tokens.reasoning + (step.state === "thinking" ? 900 : 120),
          cacheRead: tokens.cacheRead + 8000,
          cacheWrite: tokens.cacheWrite + 400,
        } : tokens;
        const reported = (item.reportedCostUsd ?? 0) + (spent ? 0.01 : 0);
        return {
          ...item, state: step.state, activity: step.activity, toolName: step.tool, tokens: grown,
          inputTokens: grown.input, outputTokens: grown.output,
          reportedCostUsd: reported, estimatedCostUsd: reported * 1.05,
          lastOutcome: spent ? "success" as const : item.lastOutcome, lastOutcomeAt: spent ? at : item.lastOutcomeAt,
        };
      }));
      if (step.summon) setDemoApprentice(true);
      else if (tick % DEMO_STEPS.length === 6) setDemoApprentice(false);
      setDemoChronicle((current) => [event, ...current].slice(0, 250));
    }, 4800);
    return () => window.clearInterval(timer);
  }, [demoResetVersion, modeIsDemo, selectedVillage.demo, universalMode]);

  useEffect(() => {
    if (!sceneEnabled || !canvasRef.current || !labelsRef.current) return;
    const canvas = canvasRef.current;
    const labels = labelsRef.current;
    let disposed = false;
    let scene: SceneHandle | null = null;
    let observer: ResizeObserver | null = null;
    void import("./scene/VillageScene").then(({ mountVillageScene }) => {
      if (disposed) return;
      const mounted = mountVillageScene(canvas, labels, {
      onSelect: (id) => {
        if (id === "quest-board") {
          if (selectedVillageRef.current.demo) setError("Add or select a live repository to open its Quest Board.");
          else setShowQuestBoard(true);
          window.setTimeout(() => setError(""), 3500);
          return;
        }
        if (id === "git-willow") {
          if (selectedVillageRef.current.demo) {
            setError("Add or select a live repository to read its git history.");
            window.setTimeout(() => setError(""), 3500);
          } else setShowGitTree(true);
          return;
        }
        if (id === "trophy-hall") {
          setShowTrophies(true);
          return;
        }
        setSelectedId(id);
        setMode("follow");
      },
      onThreatChange: (active, kind) => {
        setWorldThreat(active ? kind : null);
        if (active) villageAudio.play("attack");
      },
      onStarGirlClick: () => setShowPrs(true),
      onHeraldClick: () => setShowHerald(true),
      onTimekeeperClick: () => setShowChronos(true),
      onWeatherStationClick: () => setWeatherStationOpen((open) => !open),
      onTimekeeperSay: (text) => {
        if (!pomodoroRunRef.current) return false;
        const id = chronosBubbleId.current + 1;
        chronosBubbleId.current = id;
        setChronosBubble({ id, text });
        if (chronosBubbleTimer.current !== null) window.clearTimeout(chronosBubbleTimer.current);
        chronosBubbleTimer.current = window.setTimeout(() => {
          setChronosBubble((current) => current?.id === id ? null : current);
          chronosBubbleTimer.current = null;
        }, 6500);
        return true;
      },
      onLyreClick: () => setShowSpotify(true),
      onPriestessClick: () => setShowAlbum((open) => !open),
      onCinematicInterrupt: () => exitCinematicRef.current(),
      onFirstPersonLost: () => { setSelectedId(null); setMode("overview"); },
      onGraveClick: (record) => setGrave(record),
      onPhaseChange: (next) => setPhase(next),
      onRainChange: (on) => {
        setRaining(on);
        villageAudio.setRain(on);
      },
      onSound: (cue, volume) => villageAudio.playSfx(cue, volume),
      onMusicDuck: (on) => villageAudio.setDuck(on),
      getRealmId: () => selectedVillageRef.current.id,
      getBallad: async (realmId) => (selectedVillageRef.current.demo ? demoBallad(selectedVillageRef.current.name) : fetchBallad(realmId)),
      onBalladPerformed: (realmId) => { if (!selectedVillageRef.current.demo) void markBalladPerformed(realmId).catch(() => undefined); },
      onBardClick: () => setShowBallad(true),
      getChatter: (who, topic) => {
        const input = chatterRef.current;
        if (!input) return null;
        const line = pickLine(topic === "santa" ? SANTA_LINES : chatterLines(input, who), lastChatter.current);
        lastChatter.current = line ?? undefined;
        return line;
      },
      onProgress: (fraction) => setProgress(fraction),
      onReady: () => setSceneReady(true),
      onSceneEvent: (kind) => { if (!selectedVillageRef.current.demo) reportSceneEvent(kind, selectedVillageRef.current.id); },
      });
      scene = mounted;
      sceneRef.current = mounted;
      setSceneFailed(false);
      if (import.meta.env.DEV) (window as unknown as { __gitkeep?: SceneHandle }).__gitkeep = mounted;
      observer = new ResizeObserver(() => mounted.resize());
      observer.observe(canvas);
      mounted.resize();
    }).catch(() => {
      if (!disposed) setSceneFailed(true);
    });
    return () => {
      disposed = true;
      observer?.disconnect();
      scene?.dispose();
      if (sceneRef.current === scene) sceneRef.current = null;
    };
  }, [sceneEnabled]);

  useEffect(() => {
    sceneRef.current?.update(agents, selectedId, mode, underAttack);
  }, [agents, selectedId, mode, underAttack, sceneReady]);
  useEffect(() => {
    sceneRef.current?.setPeaceful(peaceful);
    window.localStorage.setItem("gitkeep-peaceful", peaceful ? "on" : "off");
  }, [peaceful, sceneReady]);
  useEffect(() => {
    sceneRef.current?.setPlaybackSpeed(playbackSpeed);
    window.localStorage.setItem(SPEED_KEY, String(playbackSpeed));
  }, [playbackSpeed, sceneReady]);
  useEffect(() => { sceneRef.current?.setQuality(quality.profile, quality.power); }, [quality.profile, quality.power, sceneReady]);
  const lyrics = useLyrics(spotify.playback?.item ?? null, spotify.playing, spotifyLyrics);
  useEffect(() => {
    const track = spotify.playback?.item;
    sceneRef.current?.setMusic(track ? {
      uri: track.uri, playing: spotify.playing, positionMs: spotify.playback?.progress_ms ?? 0, stamp: spotify.playbackAt, lines: lyrics.lines,
    } : null);
  }, [spotify.playback, spotify.playbackAt, spotify.playing, lyrics.lines, sceneReady]);
  useEffect(() => { window.localStorage.setItem(VILLAGE_MUSIC_KEY, villageMusicOn ? "on" : "off"); }, [villageMusicOn]);
  useEffect(() => { window.localStorage.setItem("gitkeep-spotify-lyrics", spotifyLyrics); }, [spotifyLyrics]);
  useEffect(() => { void villageAudio.setMusicEnabled(villageMusicOn && !spotify.playing); }, [villageMusicOn, spotify.playing]);
  const realmLevel = stats?.realms[selectedVillage.id]?.level ?? 1;
  useEffect(() => { sceneRef.current?.setProgress(realmLevel); }, [realmLevel, sceneReady]);
  useEffect(() => {
    sceneRef.current?.setTrophies((stats?.trophies ?? []).map((item) => ({ id: item.id, category: item.category, tier: item.tier })));
  }, [stats?.trophies, sceneReady]);
  useEffect(() => {
    villageAudio.setMusicVolume(musicVolume);
    window.localStorage.setItem("gitkeep-music-volume", String(musicVolume));
  }, [musicVolume]);
  useEffect(() => {
    villageAudio.setSfxVolume(sfxVolume);
    window.localStorage.setItem("gitkeep-sfx-volume", String(sfxVolume));
  }, [sfxVolume]);
  useEffect(() => { villageAudio.setThreat(underAttack); }, [underAttack]);
  useEffect(() => { villageAudio.setNight(phase === "night"); }, [phase]);
  useEffect(() => {
    sceneRef.current?.setChristmas(christmas);
    window.localStorage.setItem(CHRISTMAS_KEY, christmas ? "on" : "off");
  }, [christmas, sceneReady]);
  useEffect(() => {
    sceneRef.current?.setWeather(weather);
    window.localStorage.setItem(WEATHER_KEY, weather);
  }, [weather, sceneReady]);
  useEffect(() => {
    sceneRef.current?.setLiveWeather(weather === "live" ? realWeather.weather : null);
  }, [realWeather.weather, sceneReady, weather]);
  useEffect(() => {
    if (weather !== "live" || !sceneEnabled || !sceneReady) setWeatherStationOpen(false);
  }, [weather, sceneEnabled, sceneReady]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("gitkeep-theme", theme);
  }, [theme]);
  useEffect(() => { window.localStorage.setItem(PANEL_KEY, JSON.stringify(panels)); }, [panels]);
  useEffect(() => { if (activeVillageId) window.localStorage.setItem(REALM_KEY, activeVillageId); }, [activeVillageId]);
  useEffect(() => {
    if (!sceneReady) return;
    const tick = () => {
      const state = sceneRef.current?.clock();
      if (!state) return;
      setClock((current) => current && current.label === state.label && current.phase === state.phase ? current : { label: state.label, phase: state.phase });
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [sceneReady]);
  useEffect(() => {
    const agentTitle = `${agentCountLabel(party.length)} · `;
    document.title = `${pomodoroTitle}${agentTitle}${globalAttention.length > 0 ? "(!) " : ""}Gitkeep — ${selectedVillage.name}`;
  }, [globalAttention.length, party.length, selectedVillage.name, pomodoroTitle]);

  useEffect(() => {
    const latest = chronicle[0];
    if (!latest || latest.id === lastSoundEvent.current) return;
    lastSoundEvent.current = latest.id;
    if (latest.state === "attention") villageAudio.play("permission");
    else if (latest.summary.includes("execution failed") && !peaceful) villageAudio.play("attack");
    else if (latest.summary.includes("execution succeeded")) villageAudio.play("complete");
    else if (latest.state === "working") villageAudio.play("spawn");
  }, [chronicle, peaceful]);

  const toggleDayNight = useCallback(() => {
    const next = sceneRef.current?.togglePhase();
    if (next) setPhase(next);
  }, []);
  const toggleChristmas = useCallback(() => {
    setChristmas((current) => {
      if (!current) setWeather("clear");
      return !current;
    });
  }, []);
  const setWeatherMode = useCallback((next: WeatherMode) => {
    setWeather(next);
    if (next !== "clear") setChristmas(false);
    if (next === "live" && !realWeather.location) realWeather.useCurrentLocation();
  }, [realWeather.location, realWeather.useCurrentLocation]);
  const cycleWeather = useCallback(() => {
    const next = WEATHER_ORDER[(WEATHER_ORDER.indexOf(weather) + 1) % WEATHER_ORDER.length];
    setWeatherMode(next);
  }, [setWeatherMode, weather]);
  const centerView = useCallback(() => {
    setSelectedId(null);
    setMode("overview");
    sceneRef.current?.centerView();
  }, []);

  const togglePanel = useCallback((key: keyof PanelState) => setPanels((current) => ({ ...current, [key]: !current[key] })), []);

  const enterCinematic = useCallback(() => {
    if (cinematicRef.current || !sceneReady) return;
    cinematicRef.current = true;
    hudWasHidden.current = panels.hidden;
    setCinematic(true);
    setSelectedId(null);
    setMode("overview");
    setPanels((current) => ({ ...current, hidden: true }));
    sceneRef.current?.setCinematic(true);
  }, [panels.hidden, sceneReady]);
  const exitCinematic = useCallback(() => {
    if (!cinematicRef.current) return;
    cinematicRef.current = false;
    cinematicByPomodoro.current = false;
    setCinematic(false);
    sceneRef.current?.setCinematic(false);
    if (!hudWasHidden.current) setPanels((current) => ({ ...current, hidden: false }));
  }, []);
  exitCinematicRef.current = exitCinematic;
  const toggleCinematic = useCallback(() => (cinematicRef.current ? exitCinematic() : enterCinematic()), [enterCinematic, exitCinematic]);

  const startSession = useCallback((options: StartOptions) => {
    pomodoro.start(options);
    setShowPomodoro(false);
    if (pomodoro.prefs.cinematicOnStart && sceneReady) {
      cinematicByPomodoro.current = true;
      enterCinematic();
    }
  }, [pomodoro, enterCinematic, sceneReady]);
  const openPomodoro = useCallback((tab: PomodoroTabId = "timer") => {
    setPomodoroInitialTab(tab);
    setShowPomodoro(true);
  }, []);
  quickStartRef.current = () => {
    if (pomodoro.run && !pomodoro.run.finished) {
      if (isRunning(pomodoro.run)) pomodoro.pause();
      else pomodoro.resume();
      return;
    }
    const { kind, config } = pomodoro.prefs;
    startSession({ name: `${KIND_LABEL[kind]} session`, kind, config });
  };

  useEffect(() => {
    if (pomodoroRun || !cinematicByPomodoro.current) return undefined;
    const timer = window.setTimeout(() => { if (cinematicByPomodoro.current) exitCinematic(); }, 8000);
    return () => window.clearTimeout(timer);
  }, [pomodoroRun, exitCinematic]);
  useEffect(() => { if (!pomodoroRun) setFloatOpen(false); }, [pomodoroRun]);
  const getClockAnchor = useCallback(() => sceneRef.current?.pomodoroScreen() ?? (!sceneEnabled || sceneFailed ? { x: window.innerWidth / 2, y: window.innerHeight - 24, visible: false } : null), [sceneEnabled, sceneFailed]);
  const getPriestessAnchor = useCallback(() => sceneRef.current?.priestessScreen() ?? null, []);
  const getWeatherStationAnchor = useCallback(() => sceneRef.current?.weatherStationScreen() ?? null, []);

  const toggleAudioRef = useRef<() => Promise<void>>(async () => {});
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        if (showCommands || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        event.preventDefault();
        setShowCommands(true);
        return;
      }
      if (showCommands || showToday) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || showSetup) return;
      if (event.key === "h" || event.key === "H") togglePanel("hidden");
      else if (event.key === "Escape") { exitCinematic(); setShowPrs(false); setShowHerald(false); setChronicleSelection(null); setSelectedId(null); setShowEncounters(false); setShowBallad(false); setMode("overview"); }
      else if (event.key === "o" || event.key === "O") setMode("overview");
      else if (event.key === "g" || event.key === "G") { if (selectedId) setMode((current) => current === "firstPerson" ? "follow" : "firstPerson"); }
      else if (event.key === "c" || event.key === "C") centerView();
      else if (event.key === "n" || event.key === "N") toggleDayNight();
      else if (event.key === "P" && event.shiftKey) quickStartRef.current();
      else if ((event.key === "[" || event.key === "]") && pomodoro.prefs.musicSource === "link") {
        const direction = event.key === "]" ? 1 : -1;
        pomodoro.setPrefs((current) => ({ ...current, musicPreset: cycleMusicPreset(current.musicPreset, direction) }));
      }
      else if (event.key === "p") {
        if (showPomodoro) setShowPomodoro(false);
        else openPomodoro();
      }
      else if (event.key === "v" || event.key === "V") toggleCinematic();
      else if (event.key === "x" || event.key === "X") toggleChristmas();
      else if (event.key === "r" || event.key === "R") cycleWeather();
      else if (event.key === "m" || event.key === "M") void toggleAudioRef.current();
      else if (event.key === "f" || event.key === "F") toggleFullscreen();
      else if (/^[1-9]$/.test(event.key)) {
        const target = party[Number(event.key) - 1];
        if (target) { setSelectedId(target.id); setMode("follow"); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [party, selectedId, showSetup, showCommands, showToday, showPomodoro, pomodoro.prefs.musicSource, pomodoro.setPrefs, openPomodoro, togglePanel, toggleDayNight, toggleChristmas, cycleWeather, centerView, toggleCinematic, exitCinematic, toggleFullscreen]);

  const connectOpenCode = async () => {
    const response = await fetch(`${API}/opencode/start`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: "{}" });
    if (!response.ok) {
      const body = await response.json();
      setError(body.error ?? "Could not start OpenCode");
      return;
    }
    await loadSnapshot();
  };

  const toggleAudio = async () => {
    const enabled = !soundEnabled;
    await villageAudio.setEnabled(enabled);
    setSoundEnabled(enabled);
  };
  toggleAudioRef.current = toggleAudio;

  const encounterBlock = (item: (typeof ENCOUNTERS)[number]): string | null => {
    if (peaceful && item.hostile) return "Peaceful mode is on";
    if (item.festive) return christmas ? null : "Turn on Christmas first";
    if (item.night) {
      if (phase !== "night") return "Wolves only come out at night";
      if (raining || christmas) return "Wolves only attack on clear nights";
    }
    if (item.rainy && !raining) return "Make it rain first";
    if (!item.rainy && !item.anyWeather && raining && item.hostile) return "The dragon and bear stay away while it rains";
    if (item.hostile && phase === "night") return "The village is quiet at night. Switch to day first";
    return canTriggerEncounters ? null : "Wait until this realm has no active OpenCode sessions";
  };

  const triggerEncounter = (trigger: WildlifeTrigger) => {
    setShowEncounters(false);
    const item = ENCOUNTERS.find((entry) => entry.trigger === trigger)!;
    const blocked = encounterBlock(item);
    if (blocked) {
      setError(`${item.label}: ${blocked.toLowerCase()}.`);
      return;
    }
    if (!item.festive && !canTriggerEncounters) {
      setError("Encounters are available when the selected realm has no active OpenCode sessions.");
      return;
    }
    const started = sceneRef.current?.triggerWildlife(trigger);
    if (!started) {
      setError(item.festive && phase === "day" && trigger === "santa" ? "Santa is already visiting, or the village is still loading." : "That encounter is already happening or the village is still loading.");
      return;
    }
    setWildlifeEncounterStatus(trigger === "sleigh" ? "Sleigh incoming" : `${item.label} arrived`);
    window.setTimeout(() => setWildlifeEncounterStatus(""), 4500);
    if (item.hostile) villageAudio.play("attack");
    else if (!item.festive) villageAudio.play("spawn");
  };

  const answerPermission = async (agent: Agent, decision: "once" | "always" | "reject") => {
    if (!agent.permission) return;
    if (decision === "always" && !window.confirm("Always allow this permission for this project? OpenCode will save the rule.")) return;
    let replyError: string | undefined;
    try {
      const response = await fetch(`${API}/permissions/${encodeURIComponent(agent.permission.requestId)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ sessionId: agent.sessionId, decision, confirmAlways: decision === "always" }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) replyError = body.error ?? "Could not respond to permission request";
    } catch (issue) {
      replyError = issue instanceof Error ? issue.message : "Could not respond to permission request";
    }
    await loadSnapshot();
    if (replyError) setError(replyError);
  };

  const answerQuestion = async (agent: Agent, answer: QuestionAnswer) => {
    if (!agent.question) return;
    let replyError: string | undefined;
    try {
      const response = await fetch(`${API}/questions/${encodeURIComponent(agent.question.formId)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ sessionId: agent.sessionId, answer }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) replyError = body.error ?? "Could not answer agent question";
    } catch (issue) {
      replyError = issue instanceof Error ? issue.message : "Could not answer agent question";
    }
    await loadSnapshot();
    if (replyError) setError(replyError);
  };

  const rejectQuestion = async (agent: Agent) => {
    if (!agent.question) return;
    let replyError: string | undefined;
    try {
      const response = await fetch(`${API}/questions/${encodeURIComponent(agent.question.formId)}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ sessionId: agent.sessionId }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) replyError = body.error ?? "Could not reject agent question";
    } catch (issue) {
      replyError = issue instanceof Error ? issue.message : "Could not reject agent question";
    }
    await loadSnapshot();
    if (replyError) setError(replyError);
  };

  const addRepository = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    try {
      const response = await fetch(`${API}/repositories`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ path: repoPath }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not add repository");
      if (typeof body.id === "string" && !modeIsDemo) setActiveVillageId(body.id);
      setRepoPath("");
      setShowSetup(false);
      await loadSnapshot();
      if (modeIsDemo) setError("Repository added. Select it from the realm menu to switch to live mode.");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not add repository");
    }
  };

  const toggleUniversal = async () => {
    setChangingUniversal(true);
    try {
      const response = await fetch(`${API}/universal-mode`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ enabled: !universalMode }),
      });
      if (!response.ok) throw new Error("Could not change Universal mode");
      await loadSnapshot();
      setSelectedId(null);
      setMode("overview");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not change Universal mode");
    } finally {
      setChangingUniversal(false);
    }
  };

  const filteredChronicle = chronicle.filter((entry) =>
    (eventFilter === "all" || (eventFilter === "working" ? entry.state === "working" || entry.state === "thinking" : entry.state === eventFilter)) &&
    `${entry.agentName} ${entry.state} ${entry.toolName ?? ""} ${entry.summary} ${universalMode ? realmName(villages, entry.villageId) : ""}`.toLowerCase().includes(search.toLowerCase()),
  );
  const follow = (agent: Agent) => { setSelectedId(agent.id); setMode("follow"); };
  const children = (agent: Agent) => party.filter((other) => other.parentSessionId === agent.sessionId);
  const roots = party.filter((agent) => !agent.parentSessionId || !party.some((other) => other.sessionId === agent.parentSessionId));
  const hidden = panels.hidden;
  const currentWeatherStatus = weatherStatusLabel(weather, raining, realWeather.weather?.kind ?? null);
  const villageState = attentionCount ? "Needs attention" : !peaceful && worldThreat === "dragon" ? "Dragon attack" : underAttack ? "Under attack" : workingCount ? "Quest active" : currentWeatherStatus ?? (phase === "night" ? "Quiet night" : christmas ? "Snowy" : "Peaceful");
  const selectedKids = selectedAgent ? children(selectedAgent) : [];
  const selectedRollup = selectedAgent ? rollup([selectedAgent, ...selectedKids]) : null;
  const selectedChronicle = selectedAgent ? chronicle.filter((entry) => entry.sessionId === selectedAgent.sessionId).slice(0, 6) : [];

  const renderActivity = (agent: Agent) => {
    const activity = agentActivity(agent);
    const Icon = ACTIVITY_ICONS[activity];
    return <span className={`activity-chip tone-${activity}`}><Icon size={11} />{ACTIVITY_LABEL[activity]}</span>;
  };

  const renderAgentRow = (agent: Agent, nested = false) => {
    const cost = agent.reportedCostUsd ?? agent.estimatedCostUsd;
    return (
      <div key={agent.id} className={nested ? "agent-nested" : undefined}>
        <button className={`agent-row ${selectedId === agent.id ? "selected" : ""}`} onClick={() => follow(agent)}>
          <span className="agent-swatch" style={{ background: agent.color }} />
          <span className="agent-copy">
            <strong>{agent.name}</strong>
            {agent.sessionTitle && <SessionTitle text={agent.sessionTitle} />}
            <small>{nested ? "Apprentice" : agent.role}{agent.model ? ` · ${shortModel(agent.model)}` : ""}{universalMode ? ` · ${agent.realmName ?? "Unknown realm"}` : ""}</small>
          </span>
          <span className="agent-meta">{renderActivity(agent)}{cost !== undefined && <small>{formatUsd(cost)}</small>}</span>
        </button>
        {children(agent).map((child) => renderAgentRow(child, true))}
      </div>
    );
  };

  const commands: Command[] = [
    { id: "today", label: "Today", description: "Priorities, agents, work and calendar", keywords: "dashboard overview", run: () => setShowToday(true) },
    { id: "work", label: "Work board", description: "Connected work items and signals", keywords: "tickets tasks", run: () => setShowWorkBoard(true) },
    ...(!selectedVillage.demo ? [
      { id: "quests", label: "Quest Board", description: "Browse issues and dispatch quests", keywords: "tasks github", run: () => setShowQuestBoard(true) },
      { id: "git", label: "Git history", description: "Browse this repository's commits", keywords: "tree", run: () => setShowGitTree(true) },
    ] : []),
    { id: "prs", label: "Pull requests", description: "Reviews, merges and deployments", keywords: "github pr", run: () => setShowPrs(true) },
    { id: "pomodoro", label: "Pomodoro", description: "Focus timer and sessions", keywords: "break", run: () => openPomodoro() },
    { id: "history", label: "Focus history", description: "Review past Pomodoro sessions", run: () => openPomodoro("history") },
    { id: "spotify", label: "Spotify", description: "Music and playback controls", keywords: "audio", run: () => setShowSpotify(true) },
    { id: "herald", label: "Herald", description: "Mail and calendar notices", keywords: "inbox", run: () => setShowHerald(true) },
    { id: "trophies", label: "Trophies", description: "Achievements and village progress", run: () => setShowTrophies(true) },
    { id: "settings", label: "Settings", description: "Preferences and diagnostics", run: () => { setSettingsTab("general"); setShowSetup(true); } },
    { id: "integrations", label: "Integration settings", description: "Manage connected services and agents", run: () => { setSettingsTab("integrations"); setShowSetup(true); } },
    { id: "center", label: "Center village", description: "Return the camera to the village", run: centerView },
    ...(sceneReady ? [{ id: "cinematic", label: "Toggle cinematic view", description: "Show or hide the interface", keywords: "focus camera", run: toggleCinematic }] : []),
  ];

  return (
    <main className={`stage ${!sceneEnabled || sceneFailed ? "list-only" : ""} ${hidden ? "hud-hidden" : ""} ${worldThreat ? "threat" : ""} ${mode === "firstPerson" ? "first-person" : ""}`}>
      <canvas ref={canvasRef} className="village-canvas" aria-label="Interactive 3D village" hidden={!sceneEnabled || sceneFailed} />
      <div ref={labelsRef} className="scene-labels" aria-hidden="true" />
      <div className="scene-vignette" />
      {worldThreat && <div className="threat-banner"><Swords size={14} />{THREAT_BANNER[worldThreat]}<span>{raining ? "Dryads and mages are responding" : "Guards are responding"}</span></div>}

      <header className="hud-top">
        <div className="hud-pill brand-pill">
          <span className="brand-mark"><Sparkles size={16} /></span>
          <div className="realm-block">
            <span className="micro-label">REALM</span>
            <div className="realm-pick">
              <select className="realm-select" aria-label="Select village" value={selectedVillage.id} onChange={(event) => void selectVillage(event.target.value)}>
                <option value={DEMO_VILLAGE.id}>{DEMO_VILLAGE.name}</option>
                {villages.filter((village) => !village.demo).map((village) => <option value={village.id} key={village.id}>{village.name}</option>)}
              </select>
              <ChevronDown size={13} />
            </div>
          </div>
          <button className={`subtle-button universal-toggle ${universalMode ? "on" : ""}`} aria-pressed={universalMode} disabled={changingUniversal} onClick={() => void toggleUniversal()} title="Show agents and activity from all realms">Universal</button>
          <span className="repo-meta"><GitBranch size={12} /><span className="repo-branch" title={selectedVillage.branch}>{selectedVillage.branch}</span>{selectedVillage.dirty && <span className="dirty-tag">UNCOMMITTED</span>}</span>
        </div>
        <div className="hud-pill top-actions">
          {globalAttention.length > 0 && <button className="permission-pill" onClick={() => {
            const pending = globalAttention[0];
            const target = villages.find((village) => village.id === pending.villageId || village.path === pending.location);
            if (target && !universalMode) setActiveVillageId(target.id);
            setSelectedId(pending.id);
            setMode("follow");
          }}><AlertTriangle size={13} />{globalAttention.length} agent {globalAttention.length === 1 ? "request" : "requests"}</button>}
          <span className={`connection-pill ${isDemoVillage ? "demo-pill" : snapshot?.setup.opencode === "connected" ? "live-pill" : "offline-pill"}`}><span className="live-dot" />{isDemoVillage ? "DEMO" : snapshot?.setup.opencode === "connected" ? "LIVE" : "OFFLINE"}</span>
          <button className="subtle-button" onClick={() => setShowToday(true)} title="Today's overview"><ListChecks size={14} /><span>Today</span></button>
          {!selectedVillage.demo && <>
            <button className="subtle-button quest-launch" onClick={() => setShowQuestBoard(true)} title="Quest Board"><BookOpen size={14} /><span>Quests</span></button>
          </>}
          <button className={`subtle-button work-launch ${workCount || workHasIssues ? "has-work" : ""}`} onClick={() => setShowWorkBoard(true)} title={workHasIssues ? "Work connection needs attention" : workCount ? `${workCount} awaiting you from connected services` : "Work board: tickets and signals from connected services"}><ClipboardList size={14} /><span>Work</span>{workCount > 0 && <span className="level-chip">{workCount}</span>}{workHasIssues && <AlertTriangle size={14} aria-label="Work connection needs attention" />}</button>
          <button className="subtle-button trophy-launch" onClick={() => setShowTrophies(true)} title={`Trophies and realm level (level ${realmLevel})`}><TrophyIcon size={14} /><span>Trophies</span><span className="level-chip">Lv {realmLevel}</span></button>
          <span className="top-divider" />
          <button className="icon-button" aria-label="Open commands" title="Commands (⌘K / Ctrl+K)" onClick={() => setShowCommands(true)}><Search size={16} /></button>
          <button className="icon-button" aria-label="Toggle theme" title="Toggle theme" onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
          <button className="icon-button" aria-label="Settings" title="Settings and diagnostics" onClick={() => { setSettingsTab("general"); setShowSetup(true); }}><Settings2 size={16} /></button>
          <button className="icon-button" aria-label="Refresh" title="Refresh" onClick={() => void loadSnapshot()}><RefreshCw size={15} /></button>
          <button className="icon-button focus-toggle" aria-label="Hide interface" title="Hide interface (H)" onClick={() => togglePanel("hidden")}><EyeOff size={16} /></button>
        </div>
      </header>

      <button className="reveal-button" onClick={() => togglePanel("hidden")} title="Show interface (H)" aria-label="Show interface"><Eye size={16} /><span>Show interface</span></button>

      <div className="hud-left-stack">
        <PomodoroLauncher run={pomodoroRun} now={pomodoro.now} musicOn={pomodoro.prefs.musicOn} onOpen={() => openPomodoro()} onToggleMusic={() => pomodoro.setPrefs({ musicOn: !pomodoro.prefs.musicOn })} />
        <HudPanel title="Agents" eyebrow="THE PARTY" side="left" icon={<Users size={15} />} badge={party.length} collapsed={!panels.agents} onToggle={() => togglePanel("agents")}>
          {party.length ? <div className="agent-list">{roots.map((agent) => renderAgentRow(agent))}</div> : (
            <div className="empty-state"><Users size={20} /><strong>No agents yet</strong><span>{universalMode ? "Start a session in an enabled harness and an agent will walk out of the guildhall." : "Start an OpenCode session in this repository and an agent will walk out of the guildhall."}</span></div>
          )}
          <div className="legend"><span><i className="swatch agent" />Agents glow with a ring and beam</span><span><i className="swatch npc" />Villagers are plain</span></div>
        </HudPanel>
      </div>

      <div className={`hud-right-stack ${selectedAgent ? "has-selection" : ""}`}>
        {selectedAgent && (
          <section className={`hud-panel inspector ${selectedAgent.permission || selectedAgent.question ? "has-request" : ""}`} aria-label="Character inspector">
            <header className="hud-panel-head">
              <div className={`portrait ${selectedAgent.kind}`} style={{ "--portrait-color": selectedAgent.color } as React.CSSProperties}>
                {selectedAgent.kind === "pet" ? "🐕" : selectedAgent.kind === "villager" ? "♟" : "✦"}
                <span className={`portrait-status ${selectedAgent.state}`} />
              </div>
              <div className="hud-panel-title"><span className="micro-label">{selectedAgent.parentSessionId ? "APPRENTICE" : selectedAgent.kind === "agent" ? "AGENT" : "VILLAGER"}</span><h2>{selectedAgent.name}</h2></div>
              <button className="hud-collapse" onClick={() => { setSelectedId(null); setMode("overview"); }} aria-label="Close inspector"><X size={15} /></button>
            </header>
            <div className="hud-panel-body inspector-body">
              <p className="inspector-role">{selectedAgent.role}{selectedAgent.model ? ` · ${shortModel(selectedAgent.model)}` : ""}{selectedAgent.harness ? ` · ${HARNESS_LABELS[selectedAgent.harness]}` : ""}</p>
              {selectedAgent.kind === "agent" && <div className={`state-banner tone-${agentActivity(selectedAgent)}`}><span className="state-pulse" />{ACTIVITY_LABEL[agentActivity(selectedAgent)]}{selectedAgent.toolName ? <code>{selectedAgent.toolName}</code> : null}</div>}
              {selectedAgent.kind === "agent" && selectedAgent.permission && <PermissionPanel key={selectedAgent.permission.requestId} agent={selectedAgent} onAnswer={answerPermission} />}
              {selectedAgent.kind === "agent" && !selectedAgent.permission && selectedAgent.question && <QuestionPanel key={selectedAgent.question.formId} agent={selectedAgent} onAnswer={answerQuestion} onReject={rejectQuestion} />}
              {selectedAgent.kind === "agent" && selectedAgent.state === "attention" && !selectedAgent.permission && !selectedAgent.question && <p className="agent-request-unavailable">Request details are unavailable. Try reopening Gitkeep.</p>}
              <div className="inspector-section"><span className="inspector-label">DETAILS</span>
                <div className="detail-row"><span>Session</span><code>{selectedAgent.kind === "agent" ? selectedAgent.sessionId.slice(0, 18) : "Ambient NPC"}</code></div>
                <div className="detail-row"><span>Realm</span><span>{universalMode && selectedAgent.kind === "agent" ? selectedAgent.realmName ?? "Unknown realm" : selectedVillage.name}</span></div>
                {selectedAgent.kind === "agent" ? <div className="detail-row"><span>Branch</span><span>{selectedAgent.branch ?? (universalMode ? "Unknown" : selectedVillage.branch)}</span></div> : <div className="routine-card"><Sparkles size={14} /><span>{selectedAgent.routine}</span></div>}
              </div>
              {selectedAgent.kind === "agent" && selectedRollup && (
                <div className="inspector-section">
                  <span className="inspector-label">COST &amp; TOKENS{selectedKids.length ? " · INCLUDING APPRENTICES" : ""}</span>
                  <div className="cost-compare small">
                    <div className="cost-figure reported"><span>Reported</span><strong>{selectedRollup.hasReported ? formatUsd(selectedRollup.reportedUsd) : "—"}</strong></div>
                    <div className="cost-figure estimated"><span>Estimated</span><strong>{selectedRollup.hasEstimated ? formatUsd(selectedRollup.estimatedUsd) : "—"}</strong></div>
                  </div>
                  {selectedRollup.hasReported && selectedRollup.hasEstimated && <div className="cost-delta">Δ {formatDelta(selectedRollup.reportedUsd, selectedRollup.estimatedUsd)}</div>}
                  <div className="token-table">
                    <div><span>Input</span><strong>{formatTokens(selectedRollup.tokens.input)}</strong></div>
                    <div><span>Output</span><strong>{formatTokens(selectedRollup.tokens.output)}</strong></div>
                    <div><span>Reasoning</span><strong>{formatTokens(selectedRollup.tokens.reasoning)}</strong></div>
                    <div><span>Cache read</span><strong>{formatTokens(selectedRollup.tokens.cacheRead)}</strong></div>
                    <div><span>Cache write</span><strong>{formatTokens(selectedRollup.tokens.cacheWrite)}</strong></div>
                  </div>
                  {selectedKids.map((kid) => <div key={kid.id} className="detail-row kid"><span>↳ {kid.name}</span><span>{formatUsd(kid.reportedCostUsd ?? kid.estimatedCostUsd)}</span></div>)}
                  {!selectedRollup.hasTokens && <p className="cost-note"><MessageSquare size={11} />Token data appears once OpenCode reports usage.</p>}
                </div>
              )}
              {selectedAgent.kind === "agent" && (
                <div className="inspector-section"><span className="inspector-label">RECENT ACTIVITY</span>
                  {selectedChronicle.length ? selectedChronicle.map((entry) => {
                    const Icon = ACTIVITY_ICONS[entry.activity ?? "working"];
                    return <div className="mini-event" key={entry.id}><Icon size={12} /><span>{describeEntry(entry)}</span><small>{formatTime(entry.at)}</small></div>;
                  }) : <p className="cost-note"><MessageSquare size={11} />Private prompts and reasoning are never stored.</p>}
                </div>
              )}
              <div className="inspector-bottom"><Shield size={13} />Minimal data stored locally</div>
            </div>
          </section>
        )}
        <HudPanel title="Chronicle" eyebrow={universalMode ? "ALL REALMS" : "REALM ACTIVITY"} side="right" icon={<History size={15} />} badge={chronicle.length} collapsed={!panels.chronicle} onToggle={() => togglePanel("chronicle")} className="chronicle-panel" actions={<span className="live-indicator"><span />LIVE</span>}>
          <div className="chronicle-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search activity" aria-label="Search activity" /><ListFilter size={14} /></div>
          <div className="chip-row">{(["all", "working", "attention", "complete"] as const).map((key) => <button key={key} className={eventFilter === key ? "on" : ""} onClick={() => setEventFilter(key)}>{key === "all" ? "All" : key === "working" ? "Working" : key === "attention" ? "Attention" : "Done"}</button>)}</div>
          <div className="event-list">
            {filteredChronicle.length ? filteredChronicle.map((entry, index) => {
              const Icon = ACTIVITY_ICONS[entry.activity ?? (entry.state === "attention" ? "permission" : "working")];
              return (
                 <button className="event-row" key={entry.id} onClick={() => setChronicleSelection(entry)}>
                  <div className="event-rail"><span className={`event-dot event-${entry.state}`}><Icon size={10} /></span>{index < filteredChronicle.length - 1 && <i />}</div>
                  <div className="event-copy"><div className="event-meta"><strong>{entry.agentName}</strong><span>{formatTime(entry.at)}</span></div><p>{describeEntry(entry)}</p><div className="event-tags"><span className="event-badge">{stateLabel(entry.state)}</span>{universalMode && <span className="event-badge">{realmName(villages, entry.villageId)}</span>}{entry.toolName && <span className="tool-chip">{entry.toolName}</span>}</div></div>
                </button>
              );
            }) : <div className="empty-state"><BookOpen size={20} /><strong>No activity yet</strong><span>Agent activity will appear here.</span></div>}
          </div>
        </HudPanel>
      </div>

      <div className="hud-bottom">
        <div className="scene-hint">{mode === "firstPerson" ? <span className="hint">Drag to look</span> : <><span className="hint">Drag to orbit</span><span className="hint">Scroll to zoom</span></>}<span className="hint"><kbd>C</kbd>Center</span><span className="hint"><kbd>M</kbd>Mute</span><span className="hint"><kbd>F</kbd>Fullscreen</span><span className="hint"><kbd>H</kbd>Hide UI</span><span className="hint"><kbd>R</kbd>Weather</span><span className="hint"><kbd>P</kbd>Pomodoro</span><span className="hint"><kbd>⇧P</kbd>Quick start</span><span className="hint"><kbd>V</kbd>Cinematic</span><span className="hint"><kbd>G</kbd>First person</span><span className="hint"><kbd>1–9</kbd>Follow agent</span></div>
        <HudPanel title="Village" eyebrow={isDemoVillage ? "SIMULATED" : "SYNCED"} side="bottom" icon={<ActivityIcon size={15} />} badge={villageState} center={<>
          {clock && <span className={`clock-pill ${clock.phase}`} title="In-game time" aria-label={`In-game time ${clock.label}`}>{clock.phase === "night" ? <MoonStar size={13} /> : <SunMedium size={13} />}<span className="clock-time">{clock.label}</span></span>}
          <button className={`subtle-button toggle-button ${phase === "night" ? "on" : ""}`} onClick={toggleDayNight} aria-pressed={phase === "night"} title={phase === "night" ? "Night: switch to day (N)" : "Day: switch to night (N)"}>{phase === "night" ? <MoonStar size={14} /> : <SunMedium size={14} />}<span>{phase === "night" ? "Night" : "Day"}</span></button>
          <button className={`subtle-button toggle-button ${christmas ? "on" : ""}`} onClick={toggleChristmas} aria-pressed={christmas} title={christmas ? "Christmas on: click to melt the snow (X)" : "Make the village snowy for Christmas (X)"}><Snowflake size={14} /><span>Christmas</span></button>
          <button className={`subtle-button toggle-button ${weather !== "clear" ? "on" : ""}`} onClick={cycleWeather} aria-pressed={weather !== "clear"} title={`Weather: ${WEATHER_LABEL[weather]}${weather === "live" && realWeather.weather ? ` · ${WEATHER_KIND_LABEL[realWeather.weather.kind]}` : raining ? " (raining)" : ""}. Click to change (R)`}><CloudRain size={14} /><span>{weather === "live" && realWeather.weather ? `Live · ${WEATHER_KIND_LABEL[realWeather.weather.kind]}` : WEATHER_LABEL[weather]}</span></button>
          <span className="top-divider" />
          <button className={`icon-button ${cinematic ? "on" : ""}`} aria-label="Cinematic view" aria-pressed={cinematic} disabled={!sceneReady} title={sceneReady ? "Cinematic view: hides the interface and drifts the camera (V)" : "Cinematic view needs the 3D village"} onClick={toggleCinematic}><Film size={16} /></button>
          <button className="icon-button" aria-label="Center view" title="Center view (C)" onClick={centerView}><LocateFixed size={16} /></button>
          <button className={`icon-button ${soundEnabled ? "sound-on" : ""}`} aria-label={soundEnabled ? "Mute village audio" : "Enable village audio"} title={soundEnabled ? "Mute (M)" : "Enable sound (M)"} onClick={() => void toggleAudio()}>{soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
          <button className={`icon-button ${villageMusicOn ? "" : "music-off"}`} aria-label={villageMusicOn ? "Turn village music off" : "Turn village music on"} aria-pressed={villageMusicOn} title={villageMusicOn ? "Village music on (effects stay on)" : "Village music off (effects stay on)"} onClick={() => setVillageMusicOn((on) => !on)}><Music2 size={16} /></button>
          </>} collapsed={!panels.dock} onToggle={() => togglePanel("dock")} className="dock-panel">
          <div className="dock">
            <CostPanel sessions={costs} usage={usage} compact lead={<>
              <div className="stat"><span className="micro-label">AGENTS</span><strong>{party.length}</strong><small>{agents.length - party.length} locals</small></div>
              <div className="stat"><span className="micro-label">AT WORK</span><strong>{workingCount}</strong><small>tools running</small></div>
              <div className={`stat ${attentionCount ? "alert" : ""}`}><span className="micro-label">AWAITING</span><strong>{attentionCount.toString().padStart(2, "0")}</strong><small>{attentionCount ? "review required" : workHasIssues ? "work connection needs attention" : workCount ? `${workCount} on the work board` : "all clear"}</small></div>
              <div className="stat"><span className="micro-label">TOKENS</span><strong>{costs.hasTokens ? formatTokens(totalTokens(costs.tokens)) : "—"}</strong><small>{universalMode ? "all realms" : "this realm"}</small></div>
            </>} />
            <div className="dock-controls">
              <div className="camera-toggle">
                <button className={mode === "overview" ? "selected" : ""} onClick={() => setMode("overview")}><Map size={13} /> Overview</button>
                <button className={mode === "follow" ? "selected" : ""} disabled={!selectedAgent} onClick={() => setMode("follow")}><MousePointer2 size={13} /> Follow</button>
                <button className={mode === "firstPerson" ? "selected" : ""} disabled={!selectedId} title="First-person camera from the selected character's perspective (G)" onClick={() => setMode((current) => current === "firstPerson" ? "follow" : "firstPerson")}><Eye size={13} /> First person</button>
              </div>
              <div className="control-row">
                <label className="speed-control"><Radio size={12} /><select value={playbackSpeed} onChange={(event) => setPlaybackSpeed(Number(event.target.value))} aria-label="Playback speed"><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select></label>
                <div className="encounter-menu">
                  <button ref={encounterButtonRef} className="subtle-button" onClick={() => setShowEncounters((value) => !value)} aria-expanded={showEncounters}><Swords size={13} />{wildlifeEncounterStatus || "Encounters"}</button>
                  {showEncounters && encounterAnchor && createPortal(<div className="popover" role="menu" style={encounterAnchor}>
                    {ENCOUNTERS.map((item) => {
                      const blocked = encounterBlock(item);
                      return (
                        <button key={item.trigger} role="menuitem" disabled={blocked !== null} title={blocked ?? `Trigger ${item.label.toLowerCase()} encounter`} onClick={() => triggerEncounter(item.trigger)}>
                          {item.label}
                        </button>
                      );
                    })}
                  </div>, document.body)}
                </div>
                {soundEnabled && <>
                  <label className="volume-control" title="Music volume"><Music2 size={12} /><input aria-label="Music volume" type="range" min="0" max="1" step="0.01" value={musicVolume} onChange={(event) => setMusicVolume(Number(event.target.value))} /></label>
                  <label className="volume-control" title="Effects volume"><Volume2 size={12} /><input aria-label="Effects volume" type="range" min="0" max="1" step="0.01" value={sfxVolume} onChange={(event) => setSfxVolume(Number(event.target.value))} onPointerUp={() => villageAudio.playSfx("bark", 1)} /></label>
                </>}
              </div>
              {snapshot?.playbackDelayMs ? <div className="delay-notice"><AlertTriangle size={12} />Scene is {Math.round(snapshot.playbackDelayMs / 1000)}s behind live</div> : <div className="delay-ok"><Check size={12} />Scene is up to date</div>}
            </div>
          </div>
        </HudPanel>
      </div>

      {pomodoroRun && (
        <PomodoroFloat run={pomodoroRun} now={pomodoro.now} pomodoro={pomodoro} open={floatOpen} onToggle={() => setFloatOpen((open) => !open)} getAnchor={getClockAnchor}
          cinematic={cinematic} cinematicAvailable={sceneReady} onToggleCinematic={toggleCinematic} onOpenPanel={() => openPomodoro()}
          nowPlaying={pomodoroMusic.library?.tracks.find((track) => track.id === pomodoroMusic.current)?.name} onNextTrack={pomodoroMusic.next}
          musicPlaying={Boolean(isRunning(pomodoroRun) && (pomodoroPhase === "focus" || pomodoro.prefs.musicInBreaks))}
          spotify={spotify} onOpenSpotify={() => setShowSpotify(true)} bubble={chronosBubble} />
      )}
      {weatherStationOpen && weather === "live" && sceneEnabled && sceneReady && (
        <Suspense fallback={null}><WeatherStationFloat location={realWeather.location} weather={realWeather.weather} loading={realWeather.loading} error={realWeather.weatherError}
          getAnchor={getWeatherStationAnchor} onClose={() => setWeatherStationOpen(false)} /></Suspense>
      )}

      {showSetup && <Suspense fallback={<div className="modal-backdrop" role="status">Opening settings…</div>}><SettingsWindow initialTab={settingsTab} onClose={() => setShowSetup(false)} sections={{
        general: <>
          <h3>General</h3><p className="settings-intro">The essentials for your local Gitkeep experience.</p>
          <div className="settings-section"><h4>Demo workspace</h4>
            <p className="settings-note">Demo mode uses fictional data and pauses connected accounts. Credentials and preferences can still be configured in Settings.</p>
            <button className="secondary-wide" onClick={() => void resetDemo()}>{modeIsDemo ? "Reset demo workspace" : "Switch to demo and reset"}</button>
          </div>
          <div className="settings-section"><h4>Appearance &amp; alerts</h4>
            <label className="settings-row"><span><strong>Interface theme</strong><small>Choose the look of your panels and windows.</small></span><select value={theme} onChange={(event) => setTheme(event.target.value as "dark" | "light")}><option value="dark">Dark</option><option value="light">Light</option></select></label>
            <label className="settings-row"><span><strong>Native permission alerts</strong><small>Show a minimal macOS notification while Gitkeep is running. Requires OpenCode.</small></span><input type="checkbox" checked={Boolean(snapshot?.setup.notificationsEnabled)} disabled={snapshot?.setup.opencode !== "connected"} onChange={async (event) => {
              const response = await fetch(`${API}/notifications`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ enabled: event.currentTarget.checked }) });
              if (!response.ok) { const body = await response.json(); setError(body.error ?? "Could not update notification setting"); }
              await loadSnapshot();
            }} /></label>
          </div>
          <div className="settings-section"><h4>Privacy &amp; history</h4>
            <label className="settings-row"><span><strong>Save agent text in Chronicle</strong><small>When off, new activity keeps its event details but omits prompts, replies, thinking, and tool content. Existing entries are unchanged.</small></span><input type="checkbox" checked={chronicleContentEnabled} disabled={privacySaving} onChange={(event) => void savePrivacySetting("gitkeep-chronicle-content", event.currentTarget.checked ? "on" : "off")} /></label>
            <label className="settings-row"><span><strong>Chronicle retention</strong><small>Older saved activity is permanently removed when you shorten this period or new activity is recorded.</small></span><select value={chronicleRetentionDays} disabled={privacySaving} onChange={(event) => {
              const next = event.currentTarget.value;
              const currentDays = chronicleRetentionDays === "unlimited" ? Infinity : Number(chronicleRetentionDays);
              const nextDays = next === "unlimited" ? Infinity : Number(next);
              if (nextDays < currentDays && !window.confirm(`Permanently delete Chronicle entries older than ${next} days?`)) return;
              void savePrivacySetting("gitkeep-chronicle-retention-days", next);
            }}><option value="unlimited">Keep indefinitely</option><option value="365">1 year</option><option value="90">90 days</option><option value="30">30 days</option></select></label>
            <button className="secondary-wide" disabled={privacySaving} onClick={() => void clearChronicle()}>Delete all Chronicle history</button>
            {privacyError && <p className="settings-note" role="alert">{privacyError}</p>}
          </div>
          <div className="settings-section"><h4>Diagnostics</h4><div className="diagnostic-list">
            <div className="diagnostic-row"><span className="diagnostic-icon"><Radio size={16} /></span><div><strong>OpenCode service</strong><small>{snapshot?.setup.opencode === "connected" ? `Connected · ${snapshot.setup.opencodeUrl}` : "Not connected to the local service"}</small></div><span className={`diagnostic-status ${snapshot?.setup.opencode === "connected" ? "ok" : ""}`}>{snapshot?.setup.opencode === "connected" ? "READY" : "OPTIONAL"}</span></div>
            <div className="diagnostic-row"><span className="diagnostic-icon"><GitFork size={16} /></span><div><strong>GitHub CLI</strong><small>{snapshot?.setup.gh === "available" ? "Authenticated and ready" : snapshot?.setup.gh === "unauthenticated" ? "Installed; sign in with gh auth login" : "GitHub features optional for monitoring"}</small></div><span className={`diagnostic-status ${snapshot?.setup.gh === "available" ? "ok" : ""}`}>{snapshot?.setup.gh === "available" ? "READY" : "OPTIONAL"}</span></div>
            <div className="diagnostic-row"><span className="diagnostic-icon"><Coins size={16} /></span><div><strong>Cost estimates</strong><small>{usage?.unpricedModels.length ? `No pricing for ${usage.unpricedModels.join(", ")}` : "Uses OpenCode model pricing"}</small></div><span className="diagnostic-status ok">AUTO</span></div>
          </div>{snapshot?.setup.opencode !== "connected" && <button className="secondary-wide" onClick={() => void connectOpenCode()}><RefreshCw size={15} /> Discover / start OpenCode</button>}</div>
          <div className="settings-section"><h4>Repositories</h4><form className="repo-form" onSubmit={addRepository}><label htmlFor="repo-path">Add a local repository</label><div className="input-action"><input id="repo-path" value={repoPath} onChange={(event) => setRepoPath(event.target.value)} placeholder="/Users/you/Dev/project" required /><button type="submit"><Plus size={15} /> Add</button></div><small>Enter the path to a Git checkout. No files are read or changed.</small></form></div>
          <button className="attr-launch" onClick={() => { setShowSetup(false); setShowAttributions(true); }}><HeartIcon size={14} /><span>Sounds, music &amp; credits</span><ArrowUpRight size={13} /></button>
        </>,
        village: <>
          <h3>Village</h3><p className="settings-intro">Set the mood, performance, and inhabitants of your world.</p>
          <div className="settings-section"><h4>World</h4>
            <label className="settings-row"><span><strong>3D village</strong><small>Turn off the scene to use the work panels without 3D rendering. Reload the scene by turning it back on.</small></span><input type="checkbox" checked={sceneEnabled} onChange={(event) => {
              const enabled = event.target.checked;
              window.localStorage.setItem("gitkeep-scene-enabled", enabled ? "on" : "off");
              if (!enabled) {
                exitCinematic();
                setWorldThreat(null);
                setRaining(false);
                setClock(null);
              }
              setSceneReady(false);
              setSceneFailed(false);
              setSceneEnabled(enabled);
            }} /></label>
            <label className="settings-row"><span><strong>Peaceful mode</strong><small>Prevent attacks from bears, dragons, wolves and raiders. Current attacks end immediately; friendly wildlife still visits.</small></span><input type="checkbox" checked={peaceful} onChange={(event) => setPeaceful(event.target.checked)} /></label>
            <label className="settings-row"><span><strong>Weather</strong><small>Choose clear skies, showers, or weather at a real location.</small></span><select value={weather} onChange={(event) => setWeatherMode(event.target.value as WeatherMode)}>{WEATHER_ORDER.map((mode) => <option key={mode} value={mode}>{mode === "live" ? "Live weather" : WEATHER_LABEL[mode]}</option>)}</select></label>
            {weather === "live" && <div className="weather-settings">
              <div className="weather-location-heading"><strong>{realWeather.location?.name ?? "Choose a location"}</strong><button type="button" className="weather-location-button" onClick={realWeather.useCurrentLocation}><LocateFixed size={13} />Use current location</button></div>
              <form className="weather-place-form" onSubmit={(event) => { event.preventDefault(); void realWeather.searchLocations(weatherSearch); }}>
                <label htmlFor="weather-location-search">Or search for a city or region</label>
                <div className="input-action"><input id="weather-location-search" value={weatherSearch} maxLength={100} onChange={(event) => setWeatherSearch(event.target.value)} placeholder="e.g. Järvsö, Sweden" /><button type="submit" disabled={realWeather.searching}><Search size={13} />{realWeather.searching ? "Searching" : "Search"}</button></div>
              </form>
              {realWeather.locations.length > 0 && <ul className="weather-location-results">{realWeather.locations.map((place) => <li key={`${place.latitude},${place.longitude}`}><button type="button" onClick={() => realWeather.selectLocation(place)}>{place.name}</button></li>)}</ul>}
              {realWeather.locationError && <p className="weather-status error" role="alert">{realWeather.locationError}</p>}
              {realWeather.loading && <p className="weather-status" role="status">Checking forecast…</p>}
              {realWeather.weather && <p className="weather-status" role="status">{WEATHER_KIND_LABEL[realWeather.weather.kind]} · {Math.round(realWeather.weather.temperature)}°C · Wind {Math.round(realWeather.weather.windSpeed)} km/h · Updated {new Date(realWeather.weather.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>}
              {realWeather.weatherError && <p className="weather-status error" role="alert">{realWeather.weatherError}</p>}
              <p className="weather-attribution">Forecast data © <a href="https://www.smhi.se/" target="_blank" rel="noreferrer">SMHI</a> updates hourly; this app checks every 10 minutes. City search uses <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a> with data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>. Location is saved in this browser and sent to SMHI for forecasts.</p>
            </div>}
            <label className="settings-row"><span><strong>Christmas in the village</strong><small>Cover the village in snow and welcome festive visitors.</small></span><input type="checkbox" checked={christmas} onChange={toggleChristmas} /></label>
            <label className="settings-row"><span><strong>Village performance</strong><small>{quality.profile === "auto" ? `Power: ${quality.power === "plugged-in" ? "plugged in" : quality.power === "battery" ? "battery" : "unknown · using Balanced"}` : "Manual profile · saved on this device"}</small></span><select value={quality.profile} onChange={(event) => quality.setProfile(event.target.value as QualityProfile)}>{(Object.keys(QUALITY_LABELS) as QualityProfile[]).map((profile) => <option key={profile} value={profile}>{QUALITY_LABELS[profile]}</option>)}</select></label>
          </div><div className="settings-section"><h4>Characters</h4><UnitSettings previews={sceneEnabled && !sceneFailed} /></div>
        </>,
        pomodoro: <PomodoroSettings prefs={pomodoro.prefs} setPrefs={pomodoro.setPrefs} />,
        audio: <><h3>Audio</h3><p className="settings-intro">A soundtrack for the village and your focus sessions.</p>
          <label className="settings-row"><span><strong>Village sound</strong><small>Enable village music, effects and announcements.</small></span><input type="checkbox" checked={soundEnabled} onChange={() => void toggleAudio()} /></label>
          <label className="settings-row"><span><strong>Village music volume</strong></span><input aria-label="Village music volume" type="range" min="0" max="1" step="0.01" value={musicVolume} onChange={(event) => setMusicVolume(Number(event.target.value))} /></label>
          <label className="settings-row"><span><strong>Effects volume</strong></span><input aria-label="Village effects volume" type="range" min="0" max="1" step="0.01" value={sfxVolume} onChange={(event) => setSfxVolume(Number(event.target.value))} /></label>
          <label className="settings-row"><span><strong>Spotify lyrics</strong><small>Fetch lyrics for the current song at random intervals while Spotify plays.</small></span><select value={spotifyLyrics} onChange={(event) => setSpotifyLyrics(lyricsFrequency(event.target.value))}><option value="off">Off</option><option value="sometimes">Sometimes · 5–10 min</option><option value="often">Often · 2–5 min</option></select></label>
          <div className="settings-section"><h4>Music sources</h4><AudioTab prefs={pomodoro.prefs} setPrefs={pomodoro.setPrefs} villageMusicOn={villageMusicOn} soundEnabled={soundEnabled} onToggleVillageMusic={() => setVillageMusicOn((on) => !on)} library={pomodoroMusic.library} current={pomodoroMusic.current} error={pomodoroMusic.error} onReload={pomodoroMusic.reload} onNext={pomodoroMusic.next} spotify={spotify} onOpenSpotify={() => { setShowSetup(false); setShowSpotify(true); }} runActive={Boolean(pomodoro.run && !pomodoro.run.finished)} /></div>
        </>,
        integrations: <><h3>Integrations</h3><p className="settings-intro">Connect your tools to bring agents, music, and work into the village.</p>
          <div className="settings-section"><h4>Mail &amp; calendar</h4><IntegrationSettings controller={integrations} /></div>
          <div className="settings-section"><h4>Coding agents &amp; the bard</h4><div className="diagnostic-list"><HarnessSettings harnesses={snapshot?.harnesses} onChange={() => void loadSnapshot()} /><OllamaSettings selected={balladModel} onSelect={(model) => { setBalladModel(model || undefined); void fetch(`${API}/ballad-settings`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ model }) }); }} /></div></div>
          <div className="settings-section"><h4>Quest defaults</h4><QuestDefaultsSettings /></div>
          <div className="settings-section"><h4>Work connectors</h4>
            {!signals.liveBoard ? <p className="settings-note">Loading connections…</p> : <>{signals.liveBoard.problems.map((problem) => <p className="settings-note" role="alert" key={problem}>{problem}</p>)}{signals.liveBoard.connectors.length ? <ul className="pr-list">{signals.liveBoard.connectors.map((connector) => <Connector key={connector.id} connector={connector} onToggle={signals.setLiveConnector} onProjects={signals.setLiveProjects} />)}</ul> : <p className="settings-note">No work connectors configured yet.</p>}</>}
            <ConnectorGuide />
          </div>
          <div className="settings-section"><h4>Music</h4><button className="attr-launch" onClick={() => { setShowSetup(false); setShowSpotify(true); }}><Music2 size={14} /><span>Manage Spotify connection</span><ArrowUpRight size={13} /></button></div>
        </>,
      }} /></Suspense>}
      <Suspense fallback={<div className="modal-backdrop" role="status">Opening panel…</div>}>
      {showAttributions && <AttributionsModal onBack={() => { setShowAttributions(false); setShowSetup(true); }} onClose={() => setShowAttributions(false)} />}
      {showAlbum && <AlbumPreview playback={spotify.playback} getAnchor={getPriestessAnchor} onClose={() => setShowAlbum(false)} onOpenSpotify={() => setShowSpotify(true)} />}
      {showSpotify && <SpotifyPanel spotify={spotify} onClose={() => setShowSpotify(false)} />}
      {showBallad && <BalladPanel village={selectedVillage} onClose={() => setShowBallad(false)} />}
      {showPrs && <PrPanel dashboard={prs.dashboard} demo={isDemoVillage} resetVersion={demoResetVersion} onClose={() => setShowPrs(false)} onRefresh={prs.refresh} />}
      {showHerald && <HeraldPanel notices={integrations.notices} demo={isDemoVillage} onClose={() => setShowHerald(false)} onRefresh={integrations.refreshAll} />}
      {chronicleSelection && <ChronicleDetail entry={chronicleSelection} realmName={realmName(villages, chronicleSelection.villageId)} onClose={() => setChronicleSelection(null)}
        onFollow={agents.some((agent) => agent.sessionId === chronicleSelection.sessionId || agent.name === chronicleSelection.agentName) ? () => {
          const target = agents.find((agent) => agent.sessionId === chronicleSelection.sessionId || agent.name === chronicleSelection.agentName);
          if (target) follow(target);
          setChronicleSelection(null);
        } : undefined} />}
      {showGitTree && !selectedVillage.demo && <GitTreePanel village={selectedVillage} onClose={() => setShowGitTree(false)} />}
      {showWorkBoard && <WorkBoard board={signals.board} demo={isDemoVillage} onClose={() => setShowWorkBoard(false)} onRefresh={signals.refresh} onMarkSeen={signals.markSeen} onToggle={signals.setEnabled} onProjects={signals.setProjects} />}
      {showQuestBoard && !selectedVillage.demo && <QuestBoard village={selectedVillage} agents={party.filter((agent) => agent.villageId === selectedVillage.id || (!agent.villageId && agent.location === selectedVillage.path))} onClose={() => setShowQuestBoard(false)} onDispatch={() => void loadSnapshot()} playQuestSound={() => villageAudio.play("quest")} />}
      {showChronos && <ChronosChat sessions={pomodoro.sessions} loaded={pomodoro.loaded} onClose={() => setShowChronos(false)}
        onOpenHistory={() => { setShowChronos(false); openPomodoro("history"); }}
        onOpenReports={() => { setShowChronos(false); openPomodoro("reports"); }} />}
      {showPomodoro && <PomodoroPanel pomodoro={pomodoro} realmName={selectedVillage.name} villageMusicOn={villageMusicOn} soundEnabled={soundEnabled}
        onToggleVillageMusic={() => setVillageMusicOn((on) => !on)} music={pomodoroMusic} spotify={spotify} onOpenSpotify={() => setShowSpotify(true)} onClose={() => setShowPomodoro(false)} onStart={startSession} initialTab={pomodoroInitialTab} />}
      {grave && <GravePanel record={grave} chronicle={snapshot?.chronicle ?? demoChronicle} onClose={() => setGrave(null)} />}
      {showTrophies && <TrophyPanel stats={stats} realmId={selectedVillage.id} realmName={selectedVillage.name} onClose={() => setShowTrophies(false)} />}
      {showToday && <TodayPanel key={selectedVillage.id} realmId={selectedVillage.id} realmName={selectedVillage.name} demo={isDemoVillage} agents={party} dashboard={prs.dashboard} board={signals.board} notices={integrations.notices}
        onClose={() => setShowToday(false)} onWork={() => setShowWorkBoard(true)} onPullRequests={() => setShowPrs(true)} onCalendar={() => setShowHerald(true)}
        onFocus={() => openPomodoro()} onAgent={follow} />}
      {showCommands && <CommandPalette commands={commands} onClose={() => setShowCommands(false)} />}
      </Suspense>
      <CelebrationToasts items={celebrations} onDismiss={(id) => setCelebrations((current) => current.filter((entry) => entry.id !== id))} />
      {error && <div className="toast" role="alert"><AlertTriangle size={15} />{error}<button onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div>}
      {(loading || (sceneEnabled && !sceneReady && !sceneFailed)) && (
        <div className="scene-loading" role="status" aria-live="polite">
          <span>{loading ? "Connecting…" : `Raising the village… ${Math.round(progress * 100)}%`}</span>
        </div>
      )}
      {sceneEnabled && sceneFailed && <div className="scene-loading" role="status">The 3D village could not start. Work panels remain available; disable 3D in Settings.</div>}
    </main>
  );
}

export default App;
