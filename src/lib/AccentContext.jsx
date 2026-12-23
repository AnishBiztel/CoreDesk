import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { fetchWorkspaceSettings, updateWorkspaceSettings } from "./api";
import { useTheme } from "./ThemeContext";
import { DEFAULT_ACCENT, applyAccent, isValidAccent } from "./accent";

const AccentContext = createContext(null);
const STORAGE_KEY = "coredesk-accent"; // last colour used, so the page opens in it without a blue flash

function cached() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return isValidAccent(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Which accent colour is showing, in order of priority:
 *   1. preview   - a swatch clicked in Settings but not saved yet
 *   2. personal  - the user's saved choice (Supabase account metadata, follows them across devices)
 *   3. workspace - the team default an admin set (workspace_settings.accent)
 *   4. blue      - CoreDesk's original colour
 */
export function AccentProvider({ children }) {
  const { theme } = useTheme();
  const [personal, setPersonal] = useState(undefined); // undefined = not loaded yet
  const [workspace, setWorkspace] = useState(null);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(true); // false = accent column not added yet
  const [preview, setPreview] = useState(null);
  const [fallback] = useState(cached);

  // Until the account and team settings have loaded, keep the last colour this browser used.
  const loaded = personal !== undefined && workspaceLoaded;
  const saved = personal || (workspaceLoaded ? workspace : fallback) || DEFAULT_ACCENT;
  const effective = preview || saved;

  // Read the user's choice from their account, and keep it in sync on sign-in/out.
  useEffect(() => {
    function fromSession(session) {
      const v = session?.user?.user_metadata?.accent;
      setPersonal(isValidAccent(v) ? v : session ? null : undefined);
      if (session) {
        fetchWorkspaceSettings()
          .then((ws) => {
            setWorkspaceReady(!!ws && Object.prototype.hasOwnProperty.call(ws, "accent"));
            setWorkspace(isValidAccent(ws?.accent) ? ws.accent : null);
          })
          .catch(() => {})
          .finally(() => setWorkspaceLoaded(true));
      }
    }
    supabase.auth.getSession().then(({ data }) => fromSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => fromSession(session));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    applyAccent(effective, theme === "light" ? "light" : "dark");
  }, [effective, theme]);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, saved);
    } catch {
      /* private mode: the colour still applies for this visit */
    }
  }, [saved, loaded]);

  const savePersonal = useCallback(async (choice) => {
    const value = isValidAccent(choice) ? choice : null;
    const { error } = await supabase.auth.updateUser({ data: { accent: value } });
    if (error) throw error;
    setPersonal(value);
    setPreview(null);
  }, []);

  const saveWorkspace = useCallback(async (choice) => {
    await updateWorkspaceSettings({ accent: isValidAccent(choice) ? choice : null });
    setWorkspace(isValidAccent(choice) ? choice : null);
  }, []);

  const value = { effective, saved, personal: personal ?? null, workspace, workspaceReady, preview, setPreview, savePersonal, saveWorkspace };
  return <AccentContext.Provider value={value}>{children}</AccentContext.Provider>;
}

export function useAccent() {
  const ctx = useContext(AccentContext);
  if (!ctx) throw new Error("useAccent must be used within an AccentProvider");
  return ctx;
}
