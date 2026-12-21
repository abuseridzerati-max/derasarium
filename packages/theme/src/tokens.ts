// Mirrors the hex values in theme.css for canvas/WebGL games that can't use
// CSS custom properties directly. Keep in sync with theme.css and DESIGN.md.
export const colors = {
  bg: "#070a10",
  bgSubtle: "#0b1019",
  surface: "#0e1420",
  surfaceRaised: "#151d2e",
  surfaceHover: "#1b263b",
  border: "#222d42",
  borderStrong: "#334361",
  primary: "#10b981",
  primaryHover: "#34d399",
  primaryActive: "#059669",
  onAccent: "#04130d",
  secondary: "#f59e0b",
  secondaryHover: "#fbbf24",
  secondaryActive: "#d97706",
  success: "#22c55e",
  danger: "#ef4444",
  warning: "#f59e0b",
  info: "#38bdf8",
  text: "#f3f6fc",
  textSecondary: "#cbd5e1",
  textMuted: "#8b9bb4",
} as const;

export type ThemeColorName = keyof typeof colors;

// Per-engine tag color, keyed to match the GameEngine union in games/registry.ts.
// Duplicated here (rather than imported) so this package never depends on games/.
export const categoryColors = {
  runner: "#22c55e",
  racer: "#38bdf8",
  "arena-shooter": "#f43f5e",
  "falling-block": "#fb923c",
  "physics-table": "#14b8a6",
  "turn-based-board": "#60a5fa",
  "reflex-timing": "#a3e635",
  "word-trivia": "#22d3ee",
  quiz: "#22d3ee",
} as const;

export type CategoryName = keyof typeof categoryColors;

// Reads a CSS custom property's live cascaded value from the document root.
// Use when a component needs the actual runtime value rather than the string "var(--x)".
export function getThemeColor(cssVarName: string, fallback = ""): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(cssVarName).trim();
  return value || fallback;
}
