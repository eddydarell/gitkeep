import { useEffect } from "react";
import { ArrowLeft, ArrowUpRight, AlertTriangle, Heart, X } from "lucide-react";
import { MODEL_ATTRIBUTIONS, MODELS_NOTE, MUSIC_ATTRIBUTIONS, PIXABAY_SFX_URL, SOUND_ATTRIBUTIONS } from "../attributions";

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={11} /></a>;
}

export function AttributionsModal({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); onBack(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onBack]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="setup-modal attributions-modal" role="dialog" aria-modal="true" aria-labelledby="attributions-title">
        <div className="modal-heading">
          <button className="subtle-button" onClick={onBack} autoFocus><ArrowLeft size={14} /><span>Back</span></button>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button>
        </div>
        <div className="eyebrow">CREDITS</div>
        <h2 id="attributions-title"><Heart size={20} /> Sounds, music &amp; credits</h2>
        <p className="modal-subtitle">Gitkeep's village is brought to life by the work of others. Thank you.</p>

        <h3 className="attr-section">Sound effects</h3>
        <p className="attr-note">Sound effects come from <ExtLink href={PIXABAY_SFX_URL}>Pixabay</ExtLink> and are used under the Pixabay Content License.</p>
        <ul className="attr-list">
          {SOUND_ATTRIBUTIONS.map((item) => (
            <li className="attr-item" key={item.title}>
              <div className="attr-title"><strong>{item.title}</strong>{item.missing && <span className="attr-warn"><AlertTriangle size={11} />attribution missing</span>}</div>
              {item.missing ? (
                <small>No author or source was recorded for <code>{item.files[0]}</code>. Add it to <code>src/attributions.ts</code>.</small>
              ) : (
                <>
                  <small>Sound Effect by <ExtLink href={item.authorUrl}>{item.author}</ExtLink> from <ExtLink href={item.sourceUrl}>{item.sourceName}</ExtLink></small>
                  <small className="attr-meta">{item.licence} · {item.files.join(", ")}</small>
                </>
              )}
            </li>
          ))}
        </ul>

        <h3 className="attr-section">Music</h3>
        <ul className="attr-list">
          {MUSIC_ATTRIBUTIONS.map((item) => (
            <li className="attr-item" key={item.file}>
              <div className="attr-title"><strong>{item.title}</strong></div>
              <small>by {item.author} · <ExtLink href={item.sourceUrl}>{item.sourceName}</ExtLink></small>
              <small className="attr-meta">{item.licence} · {item.file}</small>
            </li>
          ))}
        </ul>

        <h3 className="attr-section">3D models &amp; assets</h3>
        <ul className="attr-list">
          {MODEL_ATTRIBUTIONS.map((item) => (
            <li className="attr-item" key={item.file}>
              <div className="attr-title"><strong>{item.title}</strong></div>
              <small>by <ExtLink href={item.sourceUrl}>Polyfork</ExtLink> · <ExtLink href={item.licenceUrl}>{item.licence}</ExtLink></small>
              <small>{item.changes}</small>
              <small className="attr-meta">{item.file}</small>
            </li>
          ))}
        </ul>
        <p className="attr-note">{MODELS_NOTE}</p>
      </section>
    </div>
  );
}
