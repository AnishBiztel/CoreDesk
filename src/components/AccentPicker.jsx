import { useEffect, useState } from "react";
import { Check } from "../lib/icons";
import { useAccent } from "../lib/AccentContext";
import { useToast } from "./Toast";
import { ACCENTS, DEFAULT_ACCENT, accentLabel, isHex } from "../lib/accent";

// Appearance → accent colour. Clicking a swatch previews it across the whole
// app straight away; "Save my color" keeps it on the user's account (so it
// follows them to other devices); leaving Settings without saving goes back.
export default function AccentPicker({ isAdmin }) {
  const { saved, personal, workspace, workspaceReady, preview, setPreview, savePersonal, saveWorkspace } = useAccent();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const current = preview || saved;
  const dirty = !!preview && preview !== saved;

  // Unsaved previews end when the card closes.
  useEffect(() => () => setPreview(null), [setPreview]);

  async function run(fn, done) {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error("Couldn't save the colour", e?.message || "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const source = personal ? "your color" : workspace ? "workspace default" : "CoreDesk default";

  return (
    <div className="appearance-row-divider ap">
      <div className="appearance-row-label">Accent color</div>
      <div className="appearance-row-sub">
        Pick the accent color used across buttons, links and highlights on your pages. Each color has its own light and dark version.
      </div>

      <div className="ap-swatches" role="radiogroup" aria-label="Accent color">
        {ACCENTS.map((a) => {
          const on = current === a.id;
          return (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={a.name}
              title={a.name}
              className={"ap-swatch" + (on ? " is-on" : "")}
              style={{ "--sw": a.swatch }}
              onClick={() => setPreview(a.id)}
            >
              {on && <Check size={14} />}
            </button>
          );
        })}
        <label
          className={"ap-swatch ap-custom" + (isHex(current) ? " is-on" : "")}
          style={isHex(current) ? { "--sw": current } : undefined}
          title="Choose your own color"
        >
          <input
            type="color"
            aria-label="Choose your own color"
            value={isHex(current) ? current.toLowerCase() : "#0f766e"}
            onChange={(e) => setPreview(e.target.value.toUpperCase())}
          />
          {isHex(current) && <Check size={14} />}
        </label>
      </div>

      <div className="ap-actions">
        <button className="btn btn-primary btn-sm" disabled={busy || !dirty} onClick={() => run(() => savePersonal(current), `${accentLabel(current)} saved as your color`)}>
          Save my color
        </button>
        {personal && (
          <button className="ap-link" disabled={busy} onClick={() => run(() => savePersonal(null), "Using the workspace default color")}>
            Use workspace default
          </button>
        )}
        {dirty && (
          <button className="ap-link" onClick={() => setPreview(null)}>
            Cancel
          </button>
        )}
        <span className="ap-status">
          {dirty ? `Previewing ${accentLabel(current)} — not saved yet` : `${accentLabel(saved)} · ${source}`}
        </span>
      </div>

      {isAdmin && workspaceReady && (
        <div className="ap-admin">
          <span>Team default: <b>{accentLabel(workspace || DEFAULT_ACCENT)}</b>. Used by everyone who hasn't picked their own.</span>
          {current !== (workspace || DEFAULT_ACCENT) && (
            <button className="ap-link" disabled={busy} onClick={() => run(() => saveWorkspace(current), `${accentLabel(current)} is now the team default`)}>
              Make {accentLabel(current)} the team default
            </button>
          )}
        </div>
      )}
    </div>
  );
}
