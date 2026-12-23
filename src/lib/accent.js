// Accent colours: the colour used for primary buttons, links, selected tabs,
// focus rings and highlights. Each preset has a dark-mode and a light-mode
// version, tuned so white text on buttons stays readable (about 4.5:1) and
// links stay readable on the page background.
//
// A choice is stored as a preset id ("violet") or a custom hex ("#0f766e").
// "blue" is CoreDesk's original colour: choosing it removes every override,
// so the app looks exactly as it did before this feature.

export const DEFAULT_ACCENT = "blue";

// Tailwind-style scales: 50 (palest) … 900 (darkest).
const SCALES = {
  ocean: { 50: "#ECFEFF", 300: "#67E8F9", 400: "#22D3EE", 500: "#06B6D4", 600: "#0891B2", 700: "#0E7490", 800: "#155E75", 900: "#164E63" },
  violet: { 50: "#F5F3FF", 300: "#C4B5FD", 400: "#A78BFA", 500: "#8B5CF6", 600: "#7C3AED", 700: "#6D28D9", 800: "#5B21B6", 900: "#4C1D95" },
  rose: { 50: "#FFF1F2", 300: "#FDA4AF", 400: "#FB7185", 500: "#F43F5E", 600: "#E11D48", 700: "#BE123C", 800: "#9F1239", 900: "#881337" },
  amber: { 50: "#FFFBEB", 300: "#FCD34D", 400: "#FBBF24", 500: "#F59E0B", 600: "#D97706", 700: "#B45309", 800: "#92400E", 900: "#78350F" },
  green: { 50: "#F0FDF4", 300: "#86EFAC", 400: "#4ADE80", 500: "#22C55E", 600: "#16A34A", 700: "#15803D", 800: "#166534", 900: "#14532D" },
};

const STEP = { 300: 400, 400: 500, 500: 600, 600: 700, 700: 800, 800: 900, 900: 900 };

function alpha(hex, a) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// Role values for one mode from a scale. `btn` is the button shade (white text
// on it), `link` the shade used for accent text and fills in light mode.
// `darkAccent` is the fill used under white text in dark mode (current stage,
// active toggles), so light hues use a deeper shade there too.
function fromScale(s, { darkBtn = 600, lightAccent = 600, darkAccent = 500 } = {}) {
  return {
    dark: {
      accent: s[darkAccent], accentBright: s[STEP[darkAccent]], accentSoft: alpha(s[500], 0.16), accentInk: s[300],
      btn: s[darkBtn], btnHover: s[STEP[darkBtn]], btnActive: s[STEP[STEP[darkBtn]]], neutral: s[300],
    },
    light: {
      accent: s[lightAccent], accentBright: s[STEP[lightAccent]], accentSoft: s[50], accentInk: s[STEP[lightAccent]],
      btn: s[700], btnHover: s[800], btnActive: s[900], neutral: s[700],
    },
  };
}

export const ACCENTS = [
  {
    id: "blue",
    name: "Blue (default)",
    swatch: "#2563EB",
    // The stylesheet's own values; listed here only for the previews.
    roles: {
      dark: { accent: "#3B82F6", accentBright: "#2563EB", accentSoft: "rgba(59, 130, 246, 0.16)", accentInk: "#93C5FD", btn: "#2563EB", btnHover: "#1D4ED8", btnActive: "#1E40AF", neutral: "#93C5FD" },
      light: { accent: "#2563EB", accentBright: "#1D4ED8", accentSoft: "#EFF6FF", accentInk: "#1D4ED8", btn: "#0B5CAB", btnHover: "#014486", btnActive: "#032D60", neutral: "#0B5CAB" },
    },
  },
  // Lighter hues (cyan, amber, green) use one shade darker for buttons and
  // links so white text and link text keep their contrast.
  { id: "ocean", name: "Ocean", swatch: "#0891B2", roles: fromScale(SCALES.ocean, { darkBtn: 700, lightAccent: 700, darkAccent: 600 }) },
  { id: "violet", name: "Violet", swatch: "#7C3AED", roles: fromScale(SCALES.violet) },
  { id: "rose", name: "Rose", swatch: "#E11D48", roles: fromScale(SCALES.rose) },
  { id: "amber", name: "Amber", swatch: "#D97706", roles: fromScale(SCALES.amber, { darkBtn: 700, lightAccent: 700, darkAccent: 600 }) },
  { id: "green", name: "Green", swatch: "#16A34A", roles: fromScale(SCALES.green, { darkBtn: 700, lightAccent: 700, darkAccent: 600 }) },
  {
    id: "graphite",
    name: "Graphite",
    swatch: "#18181B",
    roles: {
      dark: { accent: "#71717A", accentBright: "#52525B", accentSoft: "rgba(161, 161, 170, 0.14)", accentInk: "#E4E4E7", btn: "#3F3F46", btnHover: "#52525B", btnActive: "#27272A", neutral: "#E4E4E7" },
      light: { accent: "#27272A", accentBright: "#18181B", accentSoft: "#F4F4F5", accentInk: "#18181B", btn: "#18181B", btnHover: "#27272A", btnActive: "#3F3F46", neutral: "#18181B" },
    },
  },
];

const BY_ID = Object.fromEntries(ACCENTS.map((a) => [a.id, a]));

export function isHex(v) {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
}

export function isValidAccent(v) {
  return !!BY_ID[v] || isHex(v);
}

export function accentLabel(v) {
  if (BY_ID[v]) return BY_ID[v].name.replace(" (default)", "");
  if (isHex(v)) return "Custom " + v.toUpperCase();
  return "Blue";
}

/* ---------- colour maths for custom colours ---------- */

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgbToHex({ r, g, b }) {
  return "#" + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("").toUpperCase();
}
function mix(hex, withHex, amount) {
  const a = hexToRgb(hex);
  const b = hexToRgb(withHex);
  return rgbToHex({ r: a.r + (b.r - a.r) * amount, g: a.g + (b.g - a.g) * amount, b: a.b + (b.b - a.b) * amount });
}
function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
// Darken (towards black) or lighten (towards white) until the colour reaches
// `min` contrast against `bg`.
function ensureContrast(hex, bg, min, towards) {
  let c = hex;
  for (let i = 1; i <= 20 && contrast(c, bg) < min; i++) c = mix(hex, towards, i * 0.05);
  return c;
}

const DARK_BG = "#000000";
const LIGHT_BG = "#FFFFFF";

function customRoles(base) {
  const b = base.toUpperCase();
  // Button: white text must be readable.
  const btnDark = ensureContrast(b, "#FFFFFF", 4.5, "#000000");
  // Dark mode: the accent carries white text (about 3:1, like CoreDesk blue) and must
  // still stand out on the black page; link text uses the lighter ink shade.
  let accentDark = ensureContrast(b, "#FFFFFF", 3.2, "#000000");
  if (contrast(accentDark, DARK_BG) < 3) accentDark = ensureContrast(accentDark, DARK_BG, 3, "#FFFFFF");
  const inkDark = ensureContrast(mix(b, "#FFFFFF", 0.45), DARK_BG, 7, "#FFFFFF");
  // Light mode: accent text readable on white.
  const accentLight = ensureContrast(b, LIGHT_BG, 4.5, "#000000");
  const inkLight = ensureContrast(mix(accentLight, "#000000", 0.15), LIGHT_BG, 6, "#000000");
  return {
    dark: {
      accent: accentDark, accentBright: mix(accentDark, "#000000", 0.15), accentSoft: alpha(accentDark, 0.16), accentInk: inkDark,
      btn: btnDark, btnHover: mix(btnDark, "#000000", 0.15), btnActive: mix(btnDark, "#000000", 0.3), neutral: inkDark,
    },
    light: {
      accent: accentLight, accentBright: mix(accentLight, "#000000", 0.15), accentSoft: mix(b, "#FFFFFF", 0.92), accentInk: inkLight,
      btn: btnDark, btnHover: mix(btnDark, "#000000", 0.18), btnActive: mix(btnDark, "#000000", 0.32), neutral: inkLight,
    },
  };
}

// Role values for a choice in one mode ("dark" | "light").
export function rolesFor(choice, mode) {
  const preset = BY_ID[choice];
  if (preset) return preset.roles[mode];
  if (isHex(choice)) return customRoles(choice)[mode];
  return BY_ID[DEFAULT_ACCENT].roles[mode];
}

const VARS = {
  accent: "--accent",
  accentBright: "--accent-bright",
  accentSoft: "--accent-soft",
  accentInk: "--accent-ink",
  btn: "--btn-primary",
  btnHover: "--btn-primary-hover",
  btnActive: "--btn-primary-active",
  neutral: "--btn-neutral-text",
};
const EXTRA = ["--shadow-ring", "--accent-border"];

// Puts the choice on <html> as inline custom properties for the current mode.
// The default colour clears them so the stylesheet's original values apply.
export function applyAccent(choice, mode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const st = root.style;
  if (!isValidAccent(choice) || choice === DEFAULT_ACCENT) {
    Object.values(VARS).concat(EXTRA).forEach((v) => st.removeProperty(v));
    delete root.dataset.accent;
    return;
  }
  const r = rolesFor(choice, mode);
  for (const [k, v] of Object.entries(VARS)) st.setProperty(v, r[k]);
  st.setProperty("--shadow-ring", `0 0 0 3px ${mode === "light" ? r.accentSoft : alpha(isHex(r.accent) ? r.accent : "#3B82F6", 0.18)}, 0 0 0 1px ${r.accent}`);
  st.setProperty("--accent-border", isHex(r.accent) ? alpha(r.accent, 0.35) : r.accent);
  root.dataset.accent = isHex(choice) ? "custom" : choice;
}
