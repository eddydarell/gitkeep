import { BarChart3, Clock3, History, MessageCircle, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SessionRecord } from "../pomodoro";
import { chronosReply } from "../chronosChat";
import "./ChronosChat.css";

interface Message { id: number; speaker: "chronos" | "you"; text: string }

interface ChronosChatProps {
  sessions: SessionRecord[];
  loaded: boolean;
  onClose: () => void;
  onOpenHistory: () => void;
  onOpenReports: () => void;
}

export function ChronosChat({ sessions, loaded, onClose, onOpenHistory, onOpenReports }: ChronosChatProps) {
  const [messages, setMessages] = useState<Message[]>(() => [{
    id: 0,
    speaker: "chronos",
    text: loaded ? chronosReply("summary", sessions) : "Welcome, traveller. I keep the Pomodoro chronicle: ask me about your focus, reports, averages, streak, or recent sessions.",
  }]);
  const [question, setQuestion] = useState("");
  const nextId = useRef(1);
  const messagesEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  useEffect(() => { messagesEnd.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const ask = (value: string) => {
    const text = value.trim();
    if (!text) return;
    const id = nextId.current;
    nextId.current += 2;
    setMessages((current) => [...current, { id, speaker: "you", text }, { id: id + 1, speaker: "chronos", text: chronosReply(text, sessions) }]);
    setQuestion("");
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="quest-modal chronos-chat" role="dialog" aria-modal="true" aria-labelledby="chronos-heading">
        <header className="quest-header">
          <div className="quest-emblem"><Clock3 size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">KEEPER OF THE CLOCK</span><h2 id="chronos-heading">Chronos</h2><small>{loaded ? `${sessions.length} saved sessions in the chronicle` : "Reading the chronicle…"}</small></div>
          <button className="icon-button" aria-label="Close Chronos chat" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="chronos-messages" role="log" aria-label="Conversation with Chronos" aria-live="polite">
          {messages.map((message) => <p key={message.id} className={`chronos-message ${message.speaker}`}>{message.text}</p>)}
          <div ref={messagesEnd} />
        </div>
        <div className="chronos-suggestions">
          {["How was my week?", "What's my average focus?", "Show recent sessions"].map((prompt) =>
            <button key={prompt} onClick={() => ask(prompt)}>{prompt}</button>,
          )}
        </div>
        <form className="chronos-input" onSubmit={(event) => { event.preventDefault(); ask(question); }}>
          <input value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about your Pomodoro history…" aria-label="Ask Chronos" />
          <button type="submit" disabled={!question.trim()} aria-label="Send question"><Send size={15} /></button>
        </form>
        <footer className="chronos-links">
          <button onClick={onOpenHistory}><History size={14} />Full history</button>
          <button onClick={onOpenReports}><BarChart3 size={14} />Reports &amp; averages</button>
          <span><MessageCircle size={13} />Answers use your saved sessions</span>
        </footer>
      </section>
    </div>
  );
}
