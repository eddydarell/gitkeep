import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpRight, BookOpen,
  Check, ChevronDown, CircleHelp, GitBranch, GitFork, Hammer, History,
  ListFilter, Map, MessageSquare, Moon, MousePointer2, Plus, Radio, Sun, Terminal, Volume2, VolumeX,
  RefreshCw, Search, Settings2, Shield, Sparkles, Users, X,
} from "lucide-react";
import { mountVillageScene, type SceneHandle, type WildlifeTrigger } from "./scene/VillageScene";
import { QuestBoard } from "./components/QuestBoard";
import { villageAudio } from "./scene/VillageAudio";
import { visibleInVillage } from "./scene/Behavior";
import type { Agent, ChronicleEntry, Snapshot, Village } from "./types";

const DEMO_VILLAGE: Village = {
  id: "demo-village",
  name: "The Emberfall Repository",
  path: "/demo/emberfall",
  branch: "main",
  remote: "github.com/gitkeep/emberfall",
  dirty: false,
  demo: true,
};

const DEMO_AGENTS: Agent[] = [
  { id: "demo-ori", name: "Orion", role: "Orchestrator", state: "thinking", sessionId: "demo-main", kind: "agent", color: "#d4ad62" },
  { id: "demo-vale", name: "Valen", role: "Security reviewer", state: "working", sessionId: "demo-review", kind: "agent", color: "#7892a4" },
  { id: "demo-pip", name: "Pip", role: "Research scribe", state: "idle", sessionId: "demo-docs", kind: "agent", color: "#b88858" },
  { id: "npc-mara", name: "Mara", role: "Village baker", state: "idle", sessionId: "npc-mara", kind: "villager", color: "#ba775d", routine: "Preparing the morning bread" },
  { id: "npc-eli", name: "Eli", role: "Town herbalist", state: "idle", sessionId: "npc-eli", kind: "villager", color: "#78916d", routine: "Gathering herbs by the garden" },
  { id: "npc-rowan", name: "Rowan", role: "Village courier", state: "idle", sessionId: "npc-rowan", kind: "villager", color: "#77859a", routine: "Walking the market lane" },
  { id: "npc-ada", name: "Ada", role: "Village gardener", state: "idle", sessionId: "npc-ada", kind: "villager", color: "#a77a61", routine: "Tending the square's flower beds" },
];

const DEMO_CHRONICLE: ChronicleEntry[] = [
  { id: "d1", at: new Date(Date.now() - 75000).toISOString(), agentName: "Orion", state: "thinking", villageId: DEMO_VILLAGE.id, summary: "Orion began a new session" },
  { id: "d2", at: new Date(Date.now() - 51000).toISOString(), agentName: "Valen", state: "working", toolName: "read", villageId: DEMO_VILLAGE.id, summary: "Valen started a review" },
  { id: "d3", at: new Date(Date.now() - 22000).toISOString(), agentName: "Pip", state: "idle", toolName: "search", villageId: DEMO_VILLAGE.id, summary: "Pip finished a research step" },
];

const API = "/api";

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function stateLabel(state: string) {
  return ({ thinking: "Thinking", working: "At work", idle: "Idle", attention: "Needs attention", complete: "Complete" } as Record<string, string>)[state] ?? state;
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SceneHandle | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [demoAgents, setDemoAgents] = useState(DEMO_AGENTS);
  const [demoChronicle, setDemoChronicle] = useState(DEMO_CHRONICLE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeVillageId, setActiveVillageId] = useState<string | null>(null);
  const [mode, setMode] = useState<"overview" | "follow">("overview");
  const [activeTab, setActiveTab] = useState<"village" | "history">("village");
  const [showSetup, setShowSetup] = useState(false);
  const [repoPath, setRepoPath] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showQuestBoard, setShowQuestBoard] = useState(false);
  const [openingCli, setOpeningCli] = useState(false);
  const [worldThreat, setWorldThreat] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof window !== "undefined" && window.localStorage.getItem("gitkeep-theme") === "light" ? "light" : "dark",
  );
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundVolume, setSoundVolume] = useState(0.35);
  const [wildlifeEncounterStatus, setWildlifeEncounterStatus] = useState("");
  const lastSoundEvent = useRef<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const response = await fetch(`${API}/snapshot`);
      if (!response.ok) throw new Error("Could not load Gitkeep status");
      const data = (await response.json()) as Snapshot;
      setSnapshot(data);
      setError("");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Bridge unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    const events = new EventSource(`${API}/events`);
    events.onmessage = (message) => {
      const update = JSON.parse(message.data) as { type: string; snapshot?: Snapshot; entry?: ChronicleEntry; message?: string };
      if (update.snapshot) setSnapshot(update.snapshot);
      if (update.type === "dispatch.error") setError(update.message ?? "OpenCode could not start the quest prompt.");
      if (update.entry) {
        setSnapshot((current) => current ? { ...current, chronicle: [update.entry!, ...current.chronicle].slice(0, 500) } : current);
      }
      if (update.type === "reconnected") void loadSnapshot();
    };
    events.onerror = () => setError("Bridge reconnecting…");
    const poll = window.setInterval(() => void loadSnapshot(), 30000);
    return () => {
      events.close();
      window.clearInterval(poll);
    };
  }, [loadSnapshot]);

  const modeIsDemo = snapshot?.mode !== "live";
  const villages = useMemo(() => {
    const live = snapshot?.villages ?? [];
    return [DEMO_VILLAGE, ...live.filter((village) => !village.demo)];
  }, [snapshot?.villages]);
  const selectedVillage = villages.find((v) => v.id === activeVillageId) ?? villages.find((v) => v.demo) ?? villages[0] ?? DEMO_VILLAGE;
  const selectedVillageRef = useRef(selectedVillage);
  selectedVillageRef.current = selectedVillage;
  const isDemoVillage = modeIsDemo || selectedVillage.demo === true;
  const agents = useMemo(() => {
    if (modeIsDemo || selectedVillage.demo) return demoAgents.filter(visibleInVillage);
    const monitored = (snapshot?.agents ?? []).filter((agent) => visibleInVillage(agent) && (agent.villageId === selectedVillage.id || (!agent.villageId && agent.location === selectedVillage.path)));
    const residents = DEMO_AGENTS.filter((agent) => agent.kind === "villager").map((agent) => ({
      ...agent,
      id: `${selectedVillage.id}-${agent.id}`,
      sessionId: `local-${selectedVillage.id}-${agent.id}`,
      villageId: selectedVillage.id,
    }));
    return [...monitored, ...residents];
  }, [demoAgents, modeIsDemo, selectedVillage, snapshot?.agents]);
  const chronicle = useMemo(() => {
    if (modeIsDemo || selectedVillage.demo) return demoChronicle;
    return (snapshot?.chronicle ?? []).filter((entry) => entry.villageId === selectedVillage.id);
  }, [demoChronicle, modeIsDemo, selectedVillage, snapshot?.chronicle]);
  const selectedAgent = agents.find((agent) => agent.id === selectedId);
  const knownTokenAgents = agents.filter((agent) => agent.inputTokens !== undefined || agent.outputTokens !== undefined).length;
  const tokenTotal = agents.reduce((sum, agent) => sum + (agent.inputTokens ?? 0) + (agent.outputTokens ?? 0), 0);
  const reportedCosts = agents.flatMap((agent) => agent.reportedCostUsd === undefined ? [] : [agent.reportedCostUsd]);
  const globalAttention = (snapshot?.agents ?? []).filter((agent) => agent.state === "attention");
  const latestFailure = chronicle.findIndex((entry) => /execution failed|tool failed/i.test(entry.summary));
  const latestSuccess = chronicle.findIndex((entry) => /execution succeeded|tool success/i.test(entry.summary));
  const underAttack = worldThreat || (latestFailure >= 0 && (latestSuccess < 0 || latestFailure < latestSuccess));
  const canTriggerEncounters = Boolean(selectedVillage.demo) || agents.every((agent) => agent.kind !== "agent");

  useEffect(() => {
    if (!selectedVillage.demo) return;
    const states: Agent["state"][] = ["thinking", "working", "working", "idle", "complete"];
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      const agent = DEMO_AGENTS[tick % 3];
      const state = states[tick % states.length];
      const event: ChronicleEntry = {
        id: `demo-${Date.now()}`,
        at: new Date().toISOString(),
        sessionId: agent.sessionId,
        agentName: agent.name,
        state,
        toolName: state === "working" ? (tick % 2 ? "read" : "search") : undefined,
        villageId: DEMO_VILLAGE.id,
        summary: state === "working" ? `${agent.name} is working through a task` : state === "thinking" ? `${agent.name} is considering the next step` : state === "complete" ? `${agent.name} finished their work` : `${agent.name} completed a step`,
      };
      setDemoAgents((current) => current.map((item) => item.id === agent.id ? { ...item, state, toolName: event.toolName } : item));
      setDemoChronicle((current) => [event, ...current].slice(0, 250));
    }, 6500);
    return () => window.clearInterval(timer);
  }, [modeIsDemo, selectedVillage.demo]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const scene = mountVillageScene(canvasRef.current, (id) => {
      if (id === "quest-board") {
        if (selectedVillageRef.current.demo) {
          setError("Add or select a live repository to open its Quest Board.");
        } else {
          setShowQuestBoard(true);
        }
        window.setTimeout(() => setError(""), 3500);
        return;
      }
      setSelectedId(id);
      setMode("follow");
    }, (active) => {
      setWorldThreat(active);
      if (active) villageAudio.play("attack");
    });
    sceneRef.current = scene;
    const observer = new ResizeObserver(() => scene.resize());
    observer.observe(canvasRef.current);
    scene.resize();
    return () => {
      observer.disconnect();
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.update(agents, selectedId, mode, underAttack);
  }, [agents, selectedId, mode, underAttack]);

  useEffect(() => {
    sceneRef.current?.setPlaybackSpeed(playbackSpeed);
  }, [playbackSpeed]);

  useEffect(() => {
    villageAudio.setVolume(soundVolume);
  }, [soundVolume]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("gitkeep-theme", theme);
  }, [theme]);

  useEffect(() => {
    const latest = chronicle[0];
    if (!latest || latest.id === lastSoundEvent.current) return;
    lastSoundEvent.current = latest.id;
    if (latest.state === "attention") villageAudio.play("permission");
    else if (latest.summary.includes("execution failed")) villageAudio.play("attack");
    else if (latest.summary.includes("execution succeeded")) villageAudio.play("complete");
    else if (latest.state === "working") villageAudio.play("spawn");
  }, [chronicle]);

  const connectOpenCode = async () => {
    const response = await fetch(`${API}/opencode/start`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: "{}" });
    if (!response.ok) {
      const body = await response.json();
      setError(body.error ?? "Could not start OpenCode");
      return;
    }
    await loadSnapshot();
  };

  const openInOpenCodeCli = async () => {
    setOpeningCli(true);
    try {
      const response = await fetch(`${API}/repositories/${encodeURIComponent(selectedVillage.id)}/open-cli`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: "{}",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not open OpenCode CLI");
      await loadSnapshot();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not open OpenCode CLI");
    } finally {
      setOpeningCli(false);
    }
  };

  const toggleAudio = async () => {
    const enabled = !soundEnabled;
    await villageAudio.setEnabled(enabled);
    setSoundEnabled(enabled);
  };

  const triggerEncounter = (trigger: WildlifeTrigger) => {
    if (!canTriggerEncounters) {
      setError("Encounters are available when the selected realm has no active OpenCode sessions.");
      return;
    }
    const started = sceneRef.current?.triggerWildlife(trigger);
    if (!started) {
      setError("That encounter is already happening or the village is still loading.");
      return;
    }
    setWildlifeEncounterStatus(`${trigger === "rabbits" ? "Hares" : trigger} arrived`);
    window.setTimeout(() => setWildlifeEncounterStatus(""), 4500);
    if (trigger === "bear" || trigger === "dragon") villageAudio.play("attack");
    else villageAudio.play("spawn");
  };

  const answerPermission = async (agent: Agent, decision: "once" | "always" | "reject") => {
    if (!agent.permission) return;
    if (decision === "always" && !window.confirm("Always allow this permission for this project? OpenCode will save the rule.")) return;
    const response = await fetch(`${API}/permissions/${encodeURIComponent(agent.permission.requestId)}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
      body: JSON.stringify({ sessionId: agent.sessionId, decision, confirmAlways: decision === "always" }),
    });
    if (!response.ok) {
      const body = await response.json();
      setError(body.error ?? "Could not respond to permission request");
    } else {
      setSelectedId(null);
    }
    await loadSnapshot();
  };

  const addRepository = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    try {
      const response = await fetch(`${API}/repositories`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ path: repoPath }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not add repository");
      if (typeof body.id === "string") setActiveVillageId(body.id);
      setRepoPath("");
      setShowSetup(false);
      await loadSnapshot();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not add repository");
    }
  };

  const filteredChronicle = chronicle.filter((entry) =>
    `${entry.agentName} ${entry.state} ${entry.toolName ?? ""} ${entry.summary}`.toLowerCase().includes(search.toLowerCase()),
  );
  const attentionCount = agents.filter((agent) => agent.state === "attention").length;

  return (
    <main className="app-shell">
      <aside className="rail">
        <div className="brand-mark"><Sparkles size={18} /></div>
        <button className={`rail-button ${activeTab === "village" ? "active" : ""}`} title="Village" onClick={() => setActiveTab("village")}><Map size={18} /></button>
        <button className={`rail-button ${activeTab === "history" ? "active" : ""}`} title="Chronicle" onClick={() => setActiveTab("history")}><History size={18} /></button>
        <div className="rail-spacer" />
        <button className="rail-button" title="Setup and diagnostics" onClick={() => setShowSetup(true)}><Settings2 size={18} /></button>
        <div className="profile-dot">G</div>
      </aside>

      <section className="workspace">
        <header className="topbar">
            <div className="crumb"><span className="crumb-muted">REALMS</span><span className="crumb-sep">/</span><select className="realm-select" aria-label="Select village" value={selectedVillage.id} onChange={(event) => { setActiveVillageId(event.target.value); setSelectedId(null); }}><option value={DEMO_VILLAGE.id}>{DEMO_VILLAGE.name}</option>{villages.filter((village) => !village.demo).map((village) => <option value={village.id} key={village.id}>{village.name}</option>)}</select><ChevronDown size={14} /></div>
          <div className="top-actions">
            {globalAttention.length > 0 && <button className="permission-pill" onClick={() => {
              const pendingAgent = globalAttention[0];
              const targetVillage = villages.find((village) => village.id === pendingAgent.villageId || village.path === pendingAgent.location);
              if (targetVillage) setActiveVillageId(targetVillage.id);
              setSelectedId(pendingAgent.id);
              setMode("follow");
            }}><AlertTriangle size={13} />{globalAttention.length} permission {globalAttention.length === 1 ? "request" : "requests"}</button>}
            <span className={`connection-pill ${isDemoVillage ? "demo-pill" : snapshot?.setup.opencode === "connected" ? "live-pill" : "offline-pill"}`}><span className="live-dot" />{isDemoVillage ? "DEMO REALM" : snapshot?.setup.opencode === "connected" ? "LIVE CONNECTION" : "SERVICE OFFLINE"}</span>
            <button className={`icon-button sound-button ${soundEnabled ? "sound-on" : ""}`} aria-label={soundEnabled ? "Mute village audio" : "Enable village audio"} title={soundEnabled ? "Mute village audio" : "Enable village audio"} onClick={() => void toggleAudio()}>{soundEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}</button>
            <button className="icon-button" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}</button>
            <button className="icon-button" aria-label="Open setup" onClick={() => setShowSetup(true)}><CircleHelp size={17} /></button>
            <button className="icon-button" aria-label="Refresh" onClick={() => void loadSnapshot()}><RefreshCw size={16} /></button>
          </div>
        </header>

        <div className="content">
          <section className="left-column">
            <div className="realm-heading">
              <div>
                <div className="eyebrow">YOUR WORK, MADE VISIBLE</div>
                <h1>{selectedVillage.name}</h1>
                <div className="repo-meta"><GitBranch size={14} />{selectedVillage.branch}<span className="meta-divider" />{selectedVillage.remote ?? "Local repository"}{selectedVillage.dirty && <span className="dirty-tag">UNCOMMITTED CHANGES</span>}</div>
              </div>
              <div className="heading-actions">{!selectedVillage.demo && <><button className="subtle-button" disabled={openingCli} onClick={() => void openInOpenCodeCli()}><Terminal size={15} />{openingCli ? "Opening…" : "Open in CLI"}</button><button className="subtle-button quest-launch" onClick={() => setShowQuestBoard(true)}><BookOpen size={15} /> Quest Board</button></>}<button className="subtle-button" onClick={() => setShowSetup(true)}><Plus size={15} /> Add realm</button></div>
            </div>

            <div className="scene-frame">
              <canvas ref={canvasRef} className="village-canvas" aria-label="Interactive 3D village" />
              <div className="scene-vignette" />
              <div className="scene-topline">
                <div className="status-card"><span className="status-icon"><Activity size={14} /></span><div><span className="micro-label">VILLAGE STATE</span><strong>{attentionCount ? "Needs attention" : underAttack ? "Under attack" : agents.some((agent) => agent.state === "working") ? "Quest active" : "Peaceful"}</strong></div></div>
                <div className="population-card"><Users size={15} /><strong>{agents.filter((agent) => agent.kind === "agent").length}</strong><span>agents</span><i />{agents.filter((agent) => agent.kind !== "agent").length}<span>locals</span></div>
              </div>
              <div className="wildlife-controls" aria-label="Wildlife encounter controls">
                <span>{wildlifeEncounterStatus || "ENCOUNTERS"}</span>
                {(["bear", "dragon", "rabbits", "rats"] as WildlifeTrigger[]).map((trigger) => (
                  <button key={trigger} disabled={!canTriggerEncounters} title={canTriggerEncounters ? `Trigger ${trigger} encounter` : "Wait until this realm has no active OpenCode sessions"} onClick={() => triggerEncounter(trigger)}>
                    {trigger === "rabbits" ? "Hares" : trigger === "rats" ? "Rats" : trigger === "bear" ? "Bear" : "Dragon"}
                  </button>
                ))}
              </div>
              <div className="scene-controls">
                <div className="camera-toggle">
                  <button className={mode === "overview" ? "selected" : ""} onClick={() => setMode("overview")}><Map size={14} /> Overview</button>
                  <button className={mode === "follow" ? "selected" : ""} disabled={!selectedAgent} onClick={() => setMode("follow")}><MousePointer2 size={14} /> Follow</button>
                </div>
                <span className="drag-hint">DRAG TO ORBIT <span>·</span> SCROLL TO ZOOM</span>
              </div>
              <div className="scene-coordinates"><span className="coordinate-dot" /> REALM INSTANCE 01 <span>·</span> {isDemoVillage ? "SIMULATED" : "SYNCED"}</div>
            </div>

            <div className="below-scene">
              <div className="section-title-row">
                <div><div className="eyebrow">THE COUNCIL</div><h2>At a glance</h2></div>
                <button className="text-button" onClick={() => setActiveTab("history")}>Open chronicle <ArrowUpRight size={14} /></button>
              </div>
              <div className="stat-grid">
                <div className="stat-card"><div className="stat-icon gold"><Users size={16} /></div><span className="stat-label">ACTIVE AGENTS</span><strong>{agents.filter((agent) => agent.kind === "agent").length}</strong><small>Across this realm</small></div>
                <div className="stat-card"><div className="stat-icon green"><Hammer size={16} /></div><span className="stat-label">AT THEIR TASK</span><strong>{agents.filter((agent) => agent.state === "working").length}</strong><small>Tools in progress</small></div>
                <div className="stat-card"><div className="stat-icon blue"><Shield size={16} /></div><span className="stat-label">AWAITING YOU</span><strong>{attentionCount.toString().padStart(2, "0")}</strong><small>{attentionCount ? "Review required" : "All clear"}</small></div>
                <div className="stat-card"><div className="stat-icon purple"><ArrowDownToLine size={16} /></div><span className="stat-label">TOKEN USE</span><strong>{knownTokenAgents ? formatTokens(tokenTotal) : "—"}</strong><small>{reportedCosts.length ? `Reported cost ${formatCurrency(reportedCosts.reduce((sum, cost) => sum + cost, 0))}` : knownTokenAgents < agents.length ? "Partial data · cost unavailable" : "Reported by OpenCode"}</small></div>
              </div>
            </div>
          </section>

          <aside className="right-column">
            <div className="chronicle-panel">
              <div className="panel-header">
                <div><div className="eyebrow">THE CHRONICLE</div><h2>Realm activity</h2></div>
                <span className="live-indicator"><span />LIVE</span>
              </div>
              <div className="chronicle-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search activity" /><ListFilter size={15} /></div>
              <div className="event-list">
                {filteredChronicle.length ? filteredChronicle.map((entry, index) => (
                  <button className="event-row" key={entry.id} onClick={() => {
                    const target = agents.find((agent) => agent.sessionId === entry.sessionId || agent.name === entry.agentName);
                    if (target) { setSelectedId(target.id); setMode("follow"); }
                  }}>
                    <div className="event-rail"><span className={`event-dot event-${entry.state}`} />{index < filteredChronicle.length - 1 && <i />}</div>
                    <div className="event-copy"><div className="event-meta"><span>{formatTime(entry.at)}</span><span className="event-badge">{stateLabel(entry.state)}</span></div><strong>{entry.agentName}</strong><p>{entry.summary}</p>{entry.toolName && <span className="tool-chip">{entry.toolName}</span>}</div>
                  </button>
                )) : <div className="empty-state"><BookOpen size={20} /><strong>No activity yet</strong><span>Agent activity will appear here.</span></div>}
              </div>
              <div className="chronicle-footer"><span><span className="footer-led" />Chronicle synced</span><span>{chronicle.length} events</span></div>
            </div>

            <div className="playback-card">
              <div className="playback-title"><span className="play-icon"><Radio size={15} /></span><div><strong>Village playback</strong><small>Animation speed</small></div></div>
              <select value={playbackSpeed} onChange={(event) => setPlaybackSpeed(Number(event.target.value))} aria-label="Playback speed">
                <option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
              </select>
              {soundEnabled && <label className="volume-control"><Volume2 size={13} /><input aria-label="Master volume" type="range" min="0" max="1" step="0.01" value={soundVolume} onChange={(event) => setSoundVolume(Number(event.target.value))} /></label>}
              {snapshot?.playbackDelayMs ? <div className="delay-notice"><AlertTriangle size={13} />Scene is {Math.round(snapshot.playbackDelayMs / 1000)}s behind live</div> : <div className="delay-ok"><Check size={13} />Scene is up to date</div>}
            </div>
          </aside>
        </div>
      </section>

      {selectedAgent && (
        <aside className="inspector">
          <div className="inspector-top"><span className="eyebrow">CHARACTER INSPECTOR</span><button className="icon-button" onClick={() => setSelectedId(null)} aria-label="Close inspector"><X size={17} /></button></div>
          <div className="character-card">
            <div className={`portrait ${selectedAgent.kind}`} style={{ "--portrait-color": selectedAgent.color } as React.CSSProperties}>
              {selectedAgent.kind === "pet" ? "🐕" : selectedAgent.kind === "villager" ? "♟" : "✦"}
              <span className={`portrait-status ${selectedAgent.state}`} />
            </div>
            <div><h2>{selectedAgent.name}</h2><p>{selectedAgent.role}</p></div>
          </div>
          <div className={`state-banner state-${selectedAgent.state}`}><span className="state-pulse" />{stateLabel(selectedAgent.state)}</div>
          {selectedAgent.permission && <div className="permission-detail"><span className="inspector-label">OPENCODE PERMISSION REQUEST</span><strong>{selectedAgent.permission.action}</strong>{selectedAgent.permission.message && <p>{selectedAgent.permission.message}</p>}{selectedAgent.permission.resources.length > 0 && <code>{selectedAgent.permission.resources.slice(0, 3).join(", ")}</code>}<div className="permission-actions"><button onClick={() => void answerPermission(selectedAgent, "once")}>Allow once</button><button onClick={() => void answerPermission(selectedAgent, "reject")}>Deny</button><button onClick={() => void answerPermission(selectedAgent, "always")}>Always allow…</button></div></div>}
          <div className="inspector-section"><span className="inspector-label">CURRENT DETAILS</span>
            <div className="detail-row"><span>Session</span><code>{selectedAgent.kind === "agent" ? selectedAgent.sessionId : "Ambient NPC"}</code></div>
            <div className="detail-row"><span>Realm</span><span>{selectedVillage.name}</span></div>
            {selectedAgent.kind === "agent" ? <div className="detail-row"><span>Branch</span><span>{selectedAgent.branch ?? selectedVillage.branch}</span></div> : <div className="routine-card"><Sparkles size={14} /><span>{selectedAgent.routine}</span></div>}
          </div>
          {selectedAgent.kind === "agent" && <div className="inspector-section"><span className="inspector-label">TOKEN USAGE</span><div className="token-rows"><div><ArrowDownToLine size={14} /><span>Input</span><strong>{formatCount(selectedAgent.inputTokens)}</strong></div><div><ArrowUpRight size={14} /><span>Output</span><strong>{formatCount(selectedAgent.outputTokens)}</strong></div></div></div>}
          {selectedAgent.kind === "agent" && <div className="inspector-section"><span className="inspector-label">LIVE NOTES</span><div className="notes-placeholder"><MessageSquare size={15} /><span>Private prompts and reasoning are not stored in Gitkeep.</span></div></div>}
          <div className="inspector-bottom"><Shield size={14} />Minimal data stored locally</div>
        </aside>
      )}

      {showSetup && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSetup(false); }}>
        <section className="setup-modal">
          <div className="modal-heading"><div className="setup-emblem"><Sparkles size={19} /></div><button className="icon-button" aria-label="Close setup" onClick={() => setShowSetup(false)}><X size={17} /></button></div>
          <div className="eyebrow">REALM CONFIGURATION</div><h2>Prepare your village</h2><p className="modal-subtitle">Connect local projects and OpenCode. Demo mode is always available without live connections.</p>
          <div className="diagnostic-list">
            <div className="diagnostic-row"><span className="diagnostic-icon"><Radio size={16} /></span><div><strong>OpenCode service</strong><small>{snapshot?.setup.opencode === "connected" ? `Connected · ${snapshot.setup.opencodeUrl}` : "Not connected to the local service"}</small></div><span className={`diagnostic-status ${snapshot?.setup.opencode === "connected" ? "ok" : ""}`}>{snapshot?.setup.opencode === "connected" ? "READY" : "OPTIONAL"}</span></div>
            <div className="diagnostic-row"><span className="diagnostic-icon"><GitFork size={16} /></span><div><strong>GitHub CLI</strong><small>{snapshot?.setup.gh === "available" ? "Authenticated and ready" : snapshot?.setup.gh === "unauthenticated" ? "Installed; sign in with gh auth login" : "GitHub features optional for monitoring"}</small></div><span className={`diagnostic-status ${snapshot?.setup.gh === "available" ? "ok" : ""}`}>{snapshot?.setup.gh === "available" ? "READY" : "OPTIONAL"}</span></div>
            <div className="diagnostic-row"><span className="diagnostic-icon"><Check size={16} /></span><div><strong>Demo realm</strong><small>Interactive scene with simulated activity</small></div><span className="diagnostic-status ok">READY</span></div>
          </div>
          <label className="notification-setting"><input type="checkbox" checked={Boolean(snapshot?.setup.notificationsEnabled)} disabled={snapshot?.setup.opencode !== "connected"} onChange={async (event) => {
            const enabled = event.currentTarget.checked;
            const response = await fetch(`${API}/notifications`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
              body: JSON.stringify({ enabled }),
            });
            if (!response.ok) {
              const body = await response.json();
              setError(body.error ?? "Could not update notification setting");
            }
            await loadSnapshot();
          }} /><span><strong>Native permission alerts</strong><small>Show a minimal macOS notification while Gitkeep is running.</small></span></label>
          {snapshot?.setup.opencode !== "connected" && <button className="secondary-wide" onClick={() => void connectOpenCode()}><RefreshCw size={15} /> Discover / start OpenCode</button>}
          <form className="repo-form" onSubmit={addRepository}><label htmlFor="repo-path">Add a local repository</label><div className="input-action"><input id="repo-path" value={repoPath} onChange={(event) => setRepoPath(event.target.value)} placeholder="/Users/you/Dev/project" required /><button type="submit"><Plus size={15} /> Add</button></div><small>Enter the path to a Git checkout. No files are read or changed.</small></form>
          <div className="modal-foot"><span><Shield size={13} />Local-only · minimal data</span><button className="text-button" onClick={() => setShowSetup(false)}>Continue to demo <ArrowUpRight size={14} /></button></div>
        </section>
      </div>}
      {showQuestBoard && !selectedVillage.demo && <QuestBoard village={selectedVillage} onClose={() => setShowQuestBoard(false)} onDispatch={() => void loadSnapshot()} playQuestSound={() => villageAudio.play("quest")} />}
      {error && <div className="toast"><AlertTriangle size={15} />{error}<button onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div>}
      {loading && <div className="loading-veil"><div className="loading-sigil"><Sparkles size={20} /></div><span>Opening the realm…</span></div>}
      {activeTab === "history" && <button className="history-chip" onClick={() => setActiveTab("village")}><History size={15} /> Chronicle view <X size={14} /></button>}
    </main>
  );
}

function formatTokens(value: number) {
  if (value === 0) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toLocaleString();
}

function formatCount(value?: number) {
  return value === undefined ? "Unavailable" : value.toLocaleString();
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(value);
}

export default App;
