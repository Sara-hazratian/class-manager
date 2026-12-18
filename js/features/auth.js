/* ============================================================
   AUTH (v9) — ورود یکپارچه (SSO) با Google از طریق Supabase OAuth.
   ------------------------------------------------------------
   ورود معلم با Google → بازگشت به برنامه (PKCE) → ادامه مراحل حساب.
   ورود پیامکی/OTP و دکمه‌های پیش‌نمایش تستی حذف شده‌اند.
   ============================================================ */
import { sb } from "../data/supabase-client.js";
import { $ } from "../core/ui.js";
import { toggleMode } from "../core/theme.js";

export async function signInWithGoogle() {
  const { error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: {
      // به همان صفحه‌ی برنامه برمی‌گردد (بدون query/hash قبلی)
      redirectTo: window.location.origin + window.location.pathname,
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;
}

export async function signOut() {
  await sb.auth.signOut();
}

export async function getSession() {
  const { data, error } = await sb.auth.getSession();
  if (error) { console.error("ClassPilot: getSession failed", error); return null; }
  return data.session;
}

/** پروفایل اولیه معلم را در پایگاه داده ایجاد می‌کند. */
export async function ensureProfile() {
  const { error } = await sb.rpc("ensure_profile", { p_role: "teacher" });
  if (error) throw error;
}

/** پاک‌کردن پارامترهای OAuth (?code=…) از آدرس بعد از بازگشت. */
export function cleanOAuthParams() {
  const u = new URL(window.location.href);
  if (!u.searchParams.has("code") && !u.hash.includes("access_token")) return;
  history.replaceState(null, "", u.pathname);
}

function renderAuthForm(errorMsg = "") {
  const root = $("#auth-screen");
  root.innerHTML = `
    <div class="auth-card animate-in">
      <button type="button" class="auth-theme-toggle" id="auth-theme-toggle" data-mode-toggle aria-label="تغییر حالت روشن و تیره">
        <svg class="icon auth-theme-toggle__moon" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8.2 8.2 0 1 0 10.5 10.5z"/></svg>
        <svg class="icon auth-theme-toggle__sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>
      </button>

      <header class="auth-card__header">
        <h1>خوش آمدید</h1>
        <p>برای ورود یا ساخت حساب، ادامه دهید</p>
      </header>

      <div class="auth-card__actions">
        <button type="button" class="auth-google-btn" id="google-btn">ادامه با Google</button>
        <p id="auth-error" class="auth-error"></p>
        <button type="button" id="auth-sign-out" class="auth-sign-out" ${errorMsg ? "" : "hidden"}>خروج از حساب</button>
      </div>
    </div>`;

  const googleBtn = $("#google-btn");
  $("#auth-error").textContent = errorMsg;

  googleBtn.addEventListener("click", async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "در حال انتقال…";
    try { await signInWithGoogle(); }
    catch (err) {
      btn.disabled = false;
      btn.textContent = "ادامه";
      $("#auth-error").textContent = err.message || "خطایی رخ داد. دوباره تلاش کنید.";
    }
  });

  $("#auth-theme-toggle").addEventListener("click", () => {
    toggleMode();
  });

  $("#auth-sign-out").addEventListener("click", async () => {
    await signOut();
    window.location.reload();
  });
}

export function initAuth(errorMsg = "") {
  renderAuthForm(errorMsg);
}
