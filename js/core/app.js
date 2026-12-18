/* ============================================================
   APP ENTRY POINT — تک ماده
   ------------------------------------------------------------
   Boot sequence: Sign in/Sign up (Auth) → route by role:
     - teacher: Setup (if profile incomplete) → main app shell
   - teacher: main class management app
   ============================================================ */
import {
  isSetupComplete, loadProfile, loadAllCollections, enablePreviewMode, getProfile,
  refreshSubscription,
} from "../data/store.js";
import { initTheme } from "./theme.js";
import { initModals, toast } from "./ui.js";
import { initRouter, switchView } from "./router.js";
import {
  initAuth, getSession, ensureProfile, cleanOAuthParams,
} from "../features/auth.js";
import { initSetup } from "../features/setup.js";
import { initHeader } from "./header.js";
import { initDashboard } from "../features/dashboard.js";
import { initStudents } from "../features/students.js";
import { initAttendance } from "../features/attendance.js";
import { initLessons } from "../features/lessons.js";
import { initLesson } from "../features/evaluations.js";
import { initHomework } from "../features/homework.js";
import { initDiscipline } from "../features/discipline.js";
import { initNotes } from "../features/notes.js";
import { initProgress } from "../features/progress.js";
import { initReports } from "../features/reports.js";
import { initSettings } from "../features/settings.js";
const SCREENS = ["auth-screen", "setup-screen", "app"];

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").catch(err => {
    console.error("ClassPilot: service worker registration failed", err);
  });
}

function showScreen(id) {
  SCREENS.forEach(s => { document.getElementById(s).hidden = (s !== id); });
}

async function boot() {
  initTheme();
  initModals();
  registerServiceWorker();

  const session = await getSession();
  cleanOAuthParams();
  if (!session) {
    showScreen("auth-screen");
    initAuth();
    return;
  }
  await afterAuthSuccess();
}

/** Routes signed-in users to the teacher workspace. */
async function afterAuthSuccess() {
  let profile = await loadProfile();
  if (!profile) {
    try { await ensureProfile(); profile = await loadProfile(); }
    catch (err) { console.error("ClassPilot: ensureProfile failed", err); }
  }
  if (!profile) {
    showScreen("auth-screen");
    initAuth("ساخت حساب انجام نشد. دوباره تلاش کنید.");
    return;
  }
  if (!isSetupComplete()) {
    showScreen("setup-screen");
    initSetup(showApp);
    return;
  }
  await showApp();
}

export async function showApp() {
  await loadAllCollections();
  showScreen("app");
  initHeader();
  initRouter();
  initDashboard();
  initStudents();
  initAttendance();
  initLessons();
  initLesson();
  initHomework();
  initDiscipline();
  initNotes();
  initProgress();
  initReports();
  initSettings();
  switchView("dashboard");
}

/** بدون هیچ ورود واقعی — مستقیم صفحه‌ی واقعی همون نقش رو با داده‌ی
    نمونه نشون می‌ده. فقط برای بررسی سریع ظاهر صفحات. */
export async function showPreview(role) {
  enablePreviewMode(role);
  await showApp();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();


// خطای ذخیره‌سازی در دیتابیس را فوراً به کاربر نشان بده.
window.addEventListener("classpilot:sync-error", e => {
  const { collection, raw } = e.detail || {};
  toast(`ذخیره نشد (${collection}): ${raw}`, "error");
  console.warn("ClassPilot sync error:", collection, raw);
});

// پیام سبز: یعنی نوشتن در دیتابیس واقعاً انجام شد.
let lastOkToast = 0;
window.addEventListener("classpilot:sync-ok", () => {
  const now = Date.now();
  if (now - lastOkToast < 1500) return;
  lastOkToast = now;
  toast("ذخیره شد ✓");
});

// وضعیت اشتراک را گاهی دوباره بخوان تا انقضا/فعال‌شدن بدون ورود دوباره اعمال شود.
async function recheckPro() {
  try {
    const role = getProfile()?.role;
    if (!role) return;
    const changed = await refreshSubscription();
    if (changed) document.dispatchEvent(new Event("pro:changed"));
  } catch (_) { /* ignore */ }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) recheckPro(); });
setInterval(recheckPro, 10 * 60 * 1000);
