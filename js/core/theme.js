/* ============================================================
   THEME — رنگ برند (data-theme) + حالت روشن/تیره (data-mode).
   انتخاب رنگ مستقل از حالت روشن یا تیره انجام می‌شود.
   ============================================================ */
import { getProfile } from "../data/store.js";

const MODE_KEY = "classpilot-mode";
const THEME_KEY = "classpilot-theme";

export const THEME_OPTIONS = [
  { id: "blue", label: "آبی", color: "#4F46E5" },
  { id: "green", label: "سبز", color: "#159A67" },
  { id: "purple", label: "بنفش", color: "#7C5CE0" },
  { id: "orange", label: "نارنجی", color: "#E8862F" },
  { id: "teal", label: "فیروزه‌ای", color: "#0891B2" },
  { id: "clay", label: "خاکی", color: "#B4533C" },
];

export function applyTheme(themeId) {
  const theme = THEME_OPTIONS.some(t => t.id === themeId) ? themeId : "blue";
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch (_) { /* ignore */ }
  document.dispatchEvent(new CustomEvent("theme:changed", { detail: { theme } }));
}

function savedMode() {
  try { const v = localStorage.getItem(MODE_KEY); if (v === "dark" || v === "light") return v; } catch (_) { /* ignore */ }
  try { return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch (_) { return "light"; }
}

export function applyMode(mode) {
  document.documentElement.dataset.mode = mode;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", mode === "dark" ? "#111827" : "#F4F7FB");
  document.querySelectorAll("[data-mode-toggle]").forEach(b => {
    b.setAttribute("aria-pressed", mode === "dark" ? "true" : "false");
    b.setAttribute("aria-label", mode === "dark" ? "تغییر به حالت روشن" : "تغییر به حالت تیره");
  });
}

export function toggleMode() {
  const next = document.documentElement.dataset.mode === "dark" ? "light" : "dark";
  try { localStorage.setItem(MODE_KEY, next); } catch (_) { /* ignore */ }
  applyMode(next);
}

export function initHeaderThemeSelector() {
  const root = document.querySelector("[data-theme-picker]");
  if (!root) return;

  const trigger = root.querySelector("[data-theme-trigger]");
  const menu = root.querySelector("[data-theme-menu]");
  if (!trigger || !menu) return;

  const saved = (() => {
    try { return localStorage.getItem(THEME_KEY) || (getProfile()?.themeColor === "clay" ? "blue" : getProfile()?.themeColor) || "blue"; }
    catch (_) { return getProfile()?.themeColor === "clay" ? "blue" : getProfile()?.themeColor || "blue"; }
  })();
  applyTheme(saved);

  menu.innerHTML = THEME_OPTIONS.map(t => `
    <button type="button" class="theme-picker__option" data-theme-id="${t.id}" title="${t.label}" aria-label="${t.label}">
      <span style="background:${t.color}"></span>
    </button>`).join("");

  const sync = () => {
    const active = document.documentElement.dataset.theme || "blue";
    root.querySelectorAll("[data-theme-id]").forEach(btn => {
      const isActive = btn.dataset.themeId === active;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
  };

  trigger.addEventListener("click", e => {
    e.stopPropagation();
    const open = root.classList.toggle("is-open");
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
  });

  menu.addEventListener("click", e => {
    const btn = e.target.closest("[data-theme-id]");
    if (!btn) return;
    applyTheme(btn.dataset.themeId);
    sync();
  });

  document.addEventListener("theme:changed", sync);

  document.addEventListener("click", e => {
    if (!root.contains(e.target)) {
      root.classList.remove("is-open");
      trigger.setAttribute("aria-expanded", "false");
    }
  });

  sync();
}

/** Call once at boot — reads the saved profile, or falls back to the default before Setup runs. */
export function initTheme() {
  let savedTheme = getProfile()?.themeColor;
  try { savedTheme = localStorage.getItem(THEME_KEY) || savedTheme; } catch (_) { /* ignore */ }
  if (!localStorage.getItem?.(THEME_KEY) && savedTheme === "clay") savedTheme = "blue";
  applyTheme(savedTheme || "blue");
  applyMode(savedMode());
  document.querySelectorAll("[data-mode-toggle]").forEach(b => b.addEventListener("click", toggleMode));
  initHeaderThemeSelector();
}
