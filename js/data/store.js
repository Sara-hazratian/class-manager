/* ============================================================
   STORE — the ONLY file that talks to Supabase.
   ------------------------------------------------------------
   Every getX() is SYNCHRONOUS on purpose (reads an in-memory
   cache) so none of the ~20 other modules that call these
   functions need to change. Every setX() is ASYNC: it updates
   the cache immediately (so the very next line of UI code sees
   the change with no await needed), then pushes the diff to
   Supabase in the background. loadAllCollections() fills every
   cache right after sign-in (see app.js).
   ============================================================ */

export function uid(_prefix) {
  // Real UUIDs — every table's "id" column in schema.sql is typed `uuid`.
  // The prefix argument is kept so existing call sites (uid("st"), uid("ev"), …)
  // still work unchanged; it's just ignored now.
  return crypto.randomUUID();
}

let currentUserId = null;
async function requireUserId() {
  if (currentUserId) return currentUserId;
  const { sb } = await import("./supabase-client.js");
  const { data } = await sb.auth.getUser();
  if (!data?.user) throw new Error("not signed in");
  currentUserId = data.user.id;
  return currentUserId;
}

/* ---------- generic list diff/sync engine, shared by every collection below ----------
   نکته‌ی مهم: صفحه‌ها اغلب همان آرایه‌ی حافظه را تغییر می‌دهند (push) و دوباره
   به set...() می‌دهند؛ پس «لیست قدیمی» و «لیست جدید» یک آرایه‌اند و مقایسه‌ی
   آن‌ها هیچ تفاوتی نشان نمی‌دهد. برای همین آخرین وضعیتِ ذخیره‌شده در دیتابیس را
   جدا (به‌صورت متن JSON) نگه می‌داریم و با آن مقایسه می‌کنیم. */
const syncedState = {};          // table -> Map(id -> JSON string)
const syncQueues = {};           // table -> Promise (ذخیره‌ها پشت‌سرهم، نه هم‌زمان)

function snapshotOf(list) { return new Map((list || []).map(r => [r.id, JSON.stringify(r)])); }
function markSynced(table, list) { syncedState[table] = snapshotOf(list); }
function markAllSynced() {
  markSynced("students", studentsCache); markSynced("groups", groupsCache);
  markSynced("attendance", attendanceCache); markSynced("evaluations", evaluationsCache);
  markSynced("homework", homeworkCache); markSynced("discipline", disciplineCache);
  markSynced("labs", labsCache); markSynced("tasks", tasksCache);
}

function diffAndSync(table, oldList, newList, toDbRow) {
  const run = () => doDiffAndSync(table, oldList, newList, toDbRow);
  const prev = syncQueues[table] || Promise.resolve();
  const next = prev.catch(() => {}).then(run);
  syncQueues[table] = next;
  return next;
}

async function doDiffAndSync(table, oldList, newList, toDbRow) {
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");

  const before = syncedState[table] || snapshotOf(oldList);
  const nowSnap = snapshotOf(newList);

  const toDeleteIds = [...before.keys()].filter(id => !nowSnap.has(id));
  const toInsert = newList.filter(r => !before.has(r.id));
  const toUpdate = newList.filter(r => before.has(r.id) && before.get(r.id) !== nowSnap.get(r.id));

  if (toDeleteIds.length) {
    const { error } = await sb.from(table).delete().in("id", toDeleteIds);
    if (error) throw error;
  }
  if (toInsert.length) {
    const { error } = await sb.from(table).insert(toInsert.map(r => toDbRow(r, teacherId)));
    if (error) throw error;
  }
  for (const row of toUpdate) {
    const { error } = await sb.from(table).update(toDbRow(row, teacherId)).eq("id", row.id);
    if (error) throw error;
  }
  syncedState[table] = nowSnap;
  if (toDeleteIds.length || toInsert.length || toUpdate.length) {
    try { window.dispatchEvent(new CustomEvent("classpilot:sync-ok", { detail: { table } })); } catch (_) {}
  }
}

function logSyncError(collection, err) {
  console.error(`ClassPilot: failed to sync "${collection}" to the database`, err);
  // به کاربر هم نشان بده — وگرنه داده فقط در حافظه‌ی صفحه می‌ماند و با تازه‌سازی می‌پرد.
  try {
    const raw = err && (err.message || err.details || err.code) ? `${err.code ? err.code + " — " : ""}${err.message || err.details}` : String(err);
    window.dispatchEvent(new CustomEvent("classpilot:sync-error", { detail: { collection, raw: String(raw).slice(0, 220) } }));
  } catch (_) { /* ignore */ }
}

/* ---------- Teacher profile + theme (Setup / Settings) ---------- */
export const THEME_COLORS = [
  { id: "blue",   label: "آبی" },
  { id: "clay",   label: "خاکی" },
  { id: "green",  label: "سبز" },
  { id: "purple", label: "بنفش" },
  { id: "orange", label: "نارنجی" },
  { id: "teal",   label: "فیروزه‌ای" },
];

let profileCache = null;
export const getProfile = () => profileCache;
export const isSetupComplete = () => Boolean(profileCache?.schoolName);

function dbRowToProfile(row) {
  if (!row) return null;
  return {
    fullName: row.full_name || "", schoolName: row.school_name || "", grade: row.grade || "",
    className: row.class_name || "", academicYear: row.academic_year || "",
    themeColor: row.theme_color || "blue", role: row.role,
    username: row.username || "", personnelCode: row.personnel_code || "",
    verified: row.verified,
  };
}

/** Fetches the signed-in user's profile row and fills the cache. Called once right
    after sign-in — see app.js's afterAuthSuccess(). */
export async function loadProfile() {
  const { sb } = await import("./supabase-client.js");
  const { data: userData } = await sb.auth.getUser();
  if (!userData?.user) { profileCache = null; return null; }
  currentUserId = userData.user.id;

  const { data, error } = await sb.from("profiles").select("*").eq("id", userData.user.id).single();
  if (error) { console.error("ClassPilot: could not load profile", error); profileCache = null; return null; }

  profileCache = dbRowToProfile(data);
  return profileCache;
}

export async function setProfile(patch) {
  const { sb } = await import("./supabase-client.js");
  const teacherId = await requireUserId();

  const dbPatch = {};
  if (patch.fullName !== undefined) dbPatch.full_name = patch.fullName;
  if (patch.schoolName !== undefined) dbPatch.school_name = patch.schoolName;
  if (patch.grade !== undefined) dbPatch.grade = patch.grade;
  if (patch.className !== undefined) dbPatch.class_name = patch.className;
  if (patch.academicYear !== undefined) dbPatch.academic_year = patch.academicYear;
  if (patch.themeColor !== undefined) dbPatch.theme_color = patch.themeColor;

  const { error } = await sb.from("profiles").update(dbPatch).eq("id", teacherId);
  if (error) throw error;

  profileCache = { ...profileCache, ...patch };
  return profileCache;
}

/* ---------- Fixed subject list (static — no database needed) ---------- */
export const SUBJECTS = [
  { id: "math",       name: "ریاضی",           icon: "i-chart",     color: "var(--color-primary)", tint: "var(--color-primary-tint)" },
  { id: "persian",    name: "فارسی",           icon: "i-book",      color: "var(--color-info)",    tint: "var(--color-info-tint)" },
  { id: "writing",    name: "نگارش",           icon: "i-edit",      color: "var(--color-plum)",    tint: "var(--color-plum-tint)" },
  { id: "science",    name: "علوم",            icon: "i-flask",     color: "var(--color-success)", tint: "var(--color-success-tint)" },
  { id: "quran",      name: "قرآن",            icon: "i-book",      color: "var(--color-warning)", tint: "var(--color-warning-tint)" },
  { id: "religious",  name: "هدیه‌های آسمان",  icon: "i-note",      color: "var(--color-plum)",    tint: "var(--color-plum-tint)" },
  { id: "social",     name: "مطالعات اجتماعی", icon: "i-map",       color: "var(--color-info)",    tint: "var(--color-info-tint)" },
  { id: "cursive",    name: "خط تحریری",       icon: "i-edit",      color: "var(--color-warning)", tint: "var(--color-warning-tint)" },
  { id: "thinking",   name: "تفکر و پژوهش",    icon: "i-clipboard", color: "var(--color-success)", tint: "var(--color-success-tint)" },
  { id: "tech",       name: "کار و فناوری",    icon: "i-clipboard", color: "var(--color-primary)", tint: "var(--color-primary-tint)" },
  { id: "art",        name: "هنر",             icon: "i-image",     color: "var(--color-plum)",    tint: "var(--color-plum-tint)" },
  { id: "sport",      name: "ورزش",            icon: "i-users",     color: "var(--color-success)", tint: "var(--color-success-tint)" },
  { id: "discipline", name: "انضباط",          icon: "i-check-cal", color: "var(--color-warning)", tint: "var(--color-warning-tint)" },
];
export function subjectById(id) { return SUBJECTS.find(s => s.id === id); }

export const SUBJECT_PAGE_COUNTS = {
  grade1: { persian: 114, math: 175, science: 103, quran: 80 },
  grade2: { quran: 110, religious: 95, persian: 114, math: 144, science: 103 },
  grade3: { quran: 113, religious: 128, persian: 128, math: 150, science: 128, social: 98 },
  grade4: { quran: 77, religious: 128, persian: 140, math: 154, science: 119, social: 103, cursive: 64 },
  grade5: { quran: 80, religious: 128, persian: 140, math: 141, science: 104, social: 129, cursive: 88 },
  grade6: { quran: 83, religious: 112, persian: 114, math: 144, science: 106, social: 151, thinking: 112, tech: 127, cursive: 55 },
};

export const DAYS = ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه"];
export function todayDayIndex() {
  const map = { 6: 0, 0: 1, 1: 2, 2: 3, 3: 4, 4: -1, 5: -1 }; // JS getDay() -> our index; Thursday & Friday = no school
  return map[new Date().getDay()];
}
export const PERIODS = 5;

/* ================================================================
   STUDENTS
   ================================================================ */
let studentsCache = [];
// این تابع همیشه لیست کامل (شامل بایگانی‌شده‌ها) را برمی‌گرداند — چون
// setStudents/setStudentsChecked برای تشخیص «چه چیزی حذف شده»، آن را
// با قبل مقایسه می‌کنند؛ اگر اینجا فیلتر می‌شد، هر بار ذخیره، بایگانی‌شده‌ها
// را به‌اشتباه «حذف‌شده» تشخیص می‌داد. برای صفحات روزمره (حضور و غیاب،
// ارزشیابی، و...) به‌جایش از getActiveStudents() استفاده کنید.
export const getStudents = () => studentsCache;
// برای صفحات روزمره — دانش‌آموز بایگانی‌شده دیگر اینجا ظاهر نمی‌شود.
export const getActiveStudents = () => studentsCache.filter(s => !s.archived);
export const getArchivedStudents = () => studentsCache.filter(s => s.archived);

function studentToDb(s, teacherId) {
  return { id: s.id, teacher_id: teacherId, name: s.name, national_id: s.nationalId, phone: s.phone || null, group_id: s.groupId || null, notes: s.notes || null };
}
function dbToStudent(r) {
  return { id: r.id, name: r.name, nationalId: r.national_id, phone: r.phone || "", groupId: r.group_id, notes: r.notes || "", teacherId: r.teacher_id, archived: r.archived || false, parentCode: r.parent_code || "" };
}

export async function setStudents(newList) {
  const oldList = studentsCache;
  studentsCache = newList;
  try { await diffAndSync("students", oldList, newList, studentToDb); }
  catch (err) { logSyncError("students", err); }
}

/** مثل setStudents، ولی خطا را قورت نمی‌دهد — برای فرم افزودن/ویرایش
    دانش‌آموز، جایی که باید فوراً بفهمیم ذخیره واقعاً موفق بود یا نه
    (مثلاً کد ملی از قبل توسط معلم دیگری ثبت شده — جلوگیری از جعل
    ارزشیابی توسط یک «معلم» ساختگی برای دانش‌آموز واقعی کس دیگری). */
export async function setStudentsChecked(newList) {
  const oldList = studentsCache;
  studentsCache = newList;
  try {
    await diffAndSync("students", oldList, newList, studentToDb);
  } catch (err) {
    studentsCache = oldList; // برگردان به حالت قبل، چون واقعاً ذخیره نشد
    const msg = (err && err.message) || "";
    // 23505 = unique_violation در Postgres؛ HTTP 409 = همان خطا از طرف API.
    // تنها قید یکتای دیگر این جدول id تصادفی است، پس هر تداخل یعنی کد ملی تکراری.
    if (err?.code === "23505" || err?.status === 409 || /duplicate key|unique constraint|national_id/i.test(msg)) {
      throw new Error("این کد ملی قبلاً برای دانش‌آموز دیگری (در کلاس دیگری) ثبت شده است.");
    }
    throw err;
  }
}

/** پایان سال تحصیلی — دانش‌آموز را بایگانی کن. سوابقش (ارزشیابی، حضور،
    گزارش‌ها) دست‌نخورده می‌ماند و خودش/والدینش هنوز می‌توانند ببینندش،
    ولی کد ملی‌اش آزاد می‌شود تا معلم سال بعد بتواند دوباره اضافه‌اش
    کند — بدون این کار، آن کد ملی برای همیشه قفل می‌ماند. */
export async function archiveStudent(studentId) {
  const { sb } = await import("./supabase-client.js");
  const { error } = await sb.from("students").update({ archived: true }).eq("id", studentId);
  if (error) throw error;
  const s = studentsCache.find(x => x.id === studentId);
  if (s) s.archived = true;
}

/* ================================================================
   GROUPS
   ================================================================ */
let groupsCache = [];
export const getGroups = () => groupsCache;

function groupToDb(g, teacherId) { return { id: g.id, teacher_id: teacherId, name: g.name }; }
function dbToGroup(r) { return { id: r.id, name: r.name }; }

export async function setGroups(newList) {
  const oldList = groupsCache;
  groupsCache = newList;
  try { await diffAndSync("groups", oldList, newList, groupToDb); }
  catch (err) { logSyncError("groups", err); }
}

/* ================================================================
   ATTENDANCE
   ================================================================ */
let attendanceCache = [];
export const getAttendance = () => attendanceCache;

function attendanceToDb(a, teacherId) {
  return { id: a.id, teacher_id: teacherId, student_id: a.studentId, date: a.date, status: a.status, late_minutes: a.lateMinutes ?? null, early_exit: !!a.earlyExit, exit_info: a.exit || null };
}
function dbToAttendance(r) {
  return { id: r.id, studentId: r.student_id, date: r.date, status: r.status, lateMinutes: r.late_minutes, earlyExit: !!r.early_exit, exit: r.exit_info || "" };
}

export async function setAttendance(newList) {
  const oldList = attendanceCache;
  attendanceCache = newList;
  try { await diffAndSync("attendance", oldList, newList, attendanceToDb); }
  catch (err) { logSyncError("attendance", err); }
}

/* ================================================================
   EVALUATIONS — page range is stored ON the record (see evaluations.js)
   ================================================================ */
let evaluationsCache = [];
export const getEvaluations = () => evaluationsCache;

function evaluationToDb(e, teacherId) {
  return { id: e.id, teacher_id: teacherId, student_id: e.studentId, subject_id: e.subjectId, period: e.period, kind: e.kind || null, level: e.level, date: e.date, page_from: e.pageFrom ?? null, page_to: e.pageTo ?? null, topic: e.topic || null };
}
function dbToEvaluation(r) {
  return { id: r.id, studentId: r.student_id, subjectId: r.subject_id, period: r.period, kind: r.kind || "", level: r.level, date: r.date, pageFrom: r.page_from, pageTo: r.page_to, topic: r.topic || "" };
}

export async function setEvaluations(newList) {
  const oldList = evaluationsCache;
  evaluationsCache = newList;
  try { await diffAndSync("evaluations", oldList, newList, evaluationToDb); }
  catch (err) { logSyncError("evaluations", err); }
}

/* ================================================================
   HOMEWORK
   ================================================================ */
let homeworkCache = [];
export const getHomework = () => homeworkCache;

function homeworkToDb(h, teacherId) {
  return { id: h.id, teacher_id: teacherId, student_id: h.studentId, subject_id: h.subjectId, date: h.date, status: h.status };
}
function dbToHomework(r) {
  return { id: r.id, studentId: r.student_id, subjectId: r.subject_id, date: r.date, status: r.status };
}

export async function setHomework(newList) {
  const oldList = homeworkCache;
  homeworkCache = newList;
  try { await diffAndSync("homework", oldList, newList, homeworkToDb); }
  catch (err) { logSyncError("homework", err); }
}

/* ================================================================
   DISCIPLINE
   ================================================================ */
let disciplineCache = [];
export const getDiscipline = () => disciplineCache;

function disciplineToDb(d, teacherId) {
  return { id: d.id, teacher_id: teacherId, student_id: d.studentId, date: d.date, type: d.type, subject_id: d.subjectId || null, description: d.description, notes: d.notes || null };
}
function dbToDiscipline(r) {
  return { id: r.id, studentId: r.student_id, date: r.date, type: r.type, subjectId: r.subject_id || "", description: r.description, notes: r.notes || "" };
}

export async function setDiscipline(newList) {
  const oldList = disciplineCache;
  disciplineCache = newList;
  try { await diffAndSync("discipline", oldList, newList, disciplineToDb); }
  catch (err) { logSyncError("discipline", err); }
}

/* ================================================================
   SCIENCE LABS
   ================================================================ */
let labsCache = [];
export const getLabs = () => labsCache;

function labToDb(l, teacherId) {
  return { id: l.id, teacher_id: teacherId, title: l.title, description: l.desc || null, notes: l.notes || null, date: l.date };
}
function dbToLab(r) {
  return { id: r.id, title: r.title, desc: r.description || "", notes: r.notes || "", date: r.date };
}

export async function setLabs(newList) {
  const oldList = labsCache;
  labsCache = newList;
  try { await diffAndSync("labs", oldList, newList, labToDb); }
  catch (err) { logSyncError("labs", err); }
}

/* ================================================================
   TASKS
   ================================================================ */
let tasksCache = [];
export const getTasks = () => tasksCache;

function taskToDb(t, teacherId) { return { id: t.id, teacher_id: teacherId, text: t.text, done: Boolean(t.done) }; }
function dbToTask(r) { return { id: r.id, text: r.text, done: r.done }; }

export async function setTasks(newList) {
  const oldList = tasksCache;
  tasksCache = newList;
  if (previewModeActive) return;
  try {
    await diffAndSync("tasks", oldList, newList, taskToDb);
  } catch (err) {
    tasksCache = oldList;
    throw err;
  }
}

/* ================================================================
   TEACHER SETTINGS — one row per teacher: general notes, weekly
   schedule, annual budgeting. A simple upsert, not a list diff.
   ================================================================ */
function defaultSchedule() {
  return {
    0: ["quran", "math", "persian", "science", "art"],
    1: ["math", "persian", "writing", "social", "sport"],
    2: ["science", "math", "quran", "persian", "art"],
    3: ["persian", "math", "religious", "writing", "sport"],
    4: ["math", "science", "social", "persian", "thinking"],
  };
}

let settingsCache = { generalNotes: "", schedule: defaultSchedule(), annualPlan: {} };

export const getGeneralNotes = () => settingsCache.generalNotes;
export const getSchedule = () => settingsCache.schedule;
export const getAnnualPlan = () => settingsCache.annualPlan;

const REPORT_TEMPLATES_KEY = "tak-madeh-report-templates";
const reportTemplatesKey = () => `${REPORT_TEMPLATES_KEY}:${currentUserId || "preview"}`;
export function getReportTemplates() {
  const saved = localStorage.getItem(reportTemplatesKey());
  if (!saved) return {};
  const parsed = JSON.parse(saved);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("قالب‌های توصیفی ذخیره‌شده معتبر نیستند.");
  }
  return parsed;
}
export function setReportTemplates(templates) {
  if (!templates || typeof templates !== "object" || Array.isArray(templates)) {
    throw new Error("قالب‌های توصیفی معتبر نیستند.");
  }
  localStorage.setItem(reportTemplatesKey(), JSON.stringify(templates));
}

async function upsertTeacherSettings(patch) {
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");
  const { error } = await sb.from("teacher_settings").upsert({ teacher_id: teacherId, ...patch });
  if (error) throw error;
}

export async function setGeneralNotes(text) {
  settingsCache.generalNotes = text;
  try { await upsertTeacherSettings({ general_notes: text }); }
  catch (err) { logSyncError("generalNotes", err); }
}
export async function setSchedule(schedule) {
  settingsCache.schedule = schedule;
  try { await upsertTeacherSettings({ schedule }); }
  catch (err) { logSyncError("schedule", err); }
}
export async function setAnnualPlan(plan) {
  settingsCache.annualPlan = plan;
  try { await upsertTeacherSettings({ annual_plan: plan }); }
  catch (err) { logSyncError("annualPlan", err); }
}

/* ================================================================
   PREVIEW MODE — لغو کامل ورود واقعی، برای دیدن سریع ظاهر هر صفحه
   با داده‌ی نمونه. هیچ تماسی با Supabase نمی‌گیرد. فقط برای بررسی
   طراحی صفحات است — قبل از استفاده‌ی واقعی باید خاموش/حذف شود.
   ================================================================ */
let previewModeActive = false;
const _previewToday = new Date().toISOString().slice(0, 10);

const PREVIEW_STUDENTS = [
  { id: "prev-s1", name: "آرمان کریمی", nationalId: "1111111111", phone: "", groupId: null, notes: "", teacherId: "prev-teacher" },
  { id: "prev-s2", name: "ستایش رضایی", nationalId: "2222222222", phone: "", groupId: null, notes: "", teacherId: "prev-teacher" },
  { id: "prev-s3", name: "پارسا احمدی", nationalId: "3333333333", phone: "", groupId: null, notes: "", teacherId: "prev-teacher" },
];
const PREVIEW_EVALUATIONS = [
  { id: "prev-e1", studentId: "prev-s1", subjectId: "math", period: "daily", kind: "participation", level: "excellent", date: _previewToday, topic: "کسرها", pageFrom: 1, pageTo: 10 },
  { id: "prev-e2", studentId: "prev-s2", subjectId: "persian", period: "daily", kind: "oral", level: "good", date: _previewToday, topic: "شعرخوانی", pageFrom: 5, pageTo: 12 },
  { id: "prev-e3", studentId: "prev-s3", subjectId: "science", period: "daily", kind: "activity", level: "needs-improvement", date: _previewToday, topic: "آزمایش آب", pageFrom: 20, pageTo: 25 },
];
const PREVIEW_ATTENDANCE = [
  { id: "prev-a1", studentId: "prev-s1", date: _previewToday, status: "present" },
  { id: "prev-a2", studentId: "prev-s2", date: _previewToday, status: "present", lateMinutes: 10 },
  { id: "prev-a3", studentId: "prev-s3", date: _previewToday, status: "absent" },
];
const PREVIEW_DISCIPLINE = [
  { id: "prev-d1", studentId: "prev-s1", date: _previewToday, type: "positive", subjectId: "", description: "کمک به هم‌کلاسی", notes: "" },
];

function applyPreviewCollections() {
  studentsCache = PREVIEW_STUDENTS;
  evaluationsCache = PREVIEW_EVALUATIONS;
  attendanceCache = PREVIEW_ATTENDANCE;
  disciplineCache = PREVIEW_DISCIPLINE;
  homeworkCache = [];
  groupsCache = [];
  labsCache = [];
  tasksCache = [{ id: "prev-t1", text: "تصحیح دفتر ریاضی", done: false }];
  settingsCache = { generalNotes: "این یک یادداشت نمونه است.", schedule: defaultSchedule(), annualPlan: {} };
}

/** One call: fills the profile + every data cache with realistic sample
    content for the given role, so you can click through that role's real
    screens without any backend/login involved. */
export function enablePreviewMode(role) {
  previewModeActive = true;
  currentUserId = "prev-teacher";

  const base = { username: "PREVIEW", verified: true, themeColor: "blue" };
  // teacher (the only role)
  profileCache = { ...base, role: "teacher", fullName: "خانم رضایی (نمونه)", schoolName: "دبستان نمونه", grade: "grade3", className: "الف", academicYear: "1405-1406" };
  applyPreviewCollections();
}

/* خواندن «همه‌ی» ردیف‌ها: Supabase در هر درخواست حداکثر ۱۰۰۰ ردیف می‌دهد؛
   حضور و غیاب و ارزشیابیِ یک سال کامل بیشتر از این است، پس صفحه‌صفحه می‌خوانیم. */
async function fetchAll(sb, table, teacherId) {
  const PAGE = 1000;
  let all = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from(table).select("*");
    if (teacherId) q = q.eq("teacher_id", teacherId);
    const { data, error } = await q.order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) return { data: all, error };
    all = all.concat(data || []);
    if (!data || data.length < PAGE) break;
  }
  return { data: all, error: null };
}

/* ================================================================
   اشتراک Pro — وضعیت از دیتابیس (تابع my_pro_status / parent_pro_status) خوانده
   می‌شود. تصمیم اصلی با RLS در خود دیتابیس است؛ این‌ها فقط برای نمایش پیام و
   قفل‌کردن رابط‌اند. (SQL: pro-setup.sql)
   ================================================================ */
const FREE_SUB = { isPro: false, state: "free", plan: "free", planCode: null, endsAt: null, upcomingStartsAt: null, pending: false };
let subscriptionCache = { ...FREE_SUB };
let parentProCache = { linked: false, active: false };
export const isPro = () => subscriptionCache.isPro;
export const getSubscription = () => subscriptionCache;
export const getParentProState = () => parentProCache;

/** وضعیت اشتراک معلم را از سرور می‌خواند. اگر وضعیت عوض شده باشد true برمی‌گرداند. */
export async function refreshSubscription() {
  const before = JSON.stringify(subscriptionCache);
  if (previewModeActive) {
    subscriptionCache = { ...FREE_SUB, isPro: true, state: "active", plan: "pro" };
    return before !== JSON.stringify(subscriptionCache);
  }
  try {
    const { sb } = await import("./supabase-client.js");
    const { data, error } = await sb.rpc("my_pro_status");
    if (error) throw error;
    subscriptionCache = {
      isPro: !!data?.is_pro,
      state: data?.state || (data?.is_pro ? "active" : "free"),
      plan: data?.plan || "free",
      planCode: data?.plan_code || null,
      endsAt: data?.ends_at || null,
      upcomingStartsAt: data?.upcoming_starts_at || null,
      pending: !!data?.pending_payment,
    };
  } catch (err) {
    console.error("ClassPilot: could not read subscription status (is monetization-setup.sql run?)", err);
    subscriptionCache = { ...FREE_SUB };
  }
  return before !== JSON.stringify(subscriptionCache);
}

/* ---- قیمت‌ها: منبع اصلی جدول plans در دیتابیس است؛ این مقادیر فقط برای نمایش وقتی
   خواندن جدول ممکن نیست (آفلاین). قیمت واقعیِ پرداخت همیشه سمت سرور تعیین می‌شود. ---- */
export const FALLBACK_PLANS = [
  { code: "term1",  title: "اشتراک نیمسال اول", priceToman: 349000 },
  { code: "term2",  title: "اشتراک نیمسال دوم", priceToman: 349000 },
  { code: "annual", title: "اشتراک سالانه",     priceToman: 499000 },
];
export async function fetchPlans() {
  try {
    const { sb } = await import("./supabase-client.js");
    const { data, error } = await sb.from("plans").select("code,title_fa,price_toman,sort_order").order("sort_order");
    if (error || !data?.length) throw error || new Error("no plans");
    return data.map(p => ({ code: p.code, title: p.title_fa, priceToman: p.price_toman }));
  } catch { return FALLBACK_PLANS; }
}

/** ساخت درخواست پرداخت در سرور. خروجی: { ok, url } یا { ok:false, error } */
export async function startPayment(planCode) {
  try {
    const { sb } = await import("./supabase-client.js");
    const { data, error } = await sb.functions.invoke("payment-create", { body: { plan_code: planCode } });
    if (error) {
      let code = "NETWORK";
      try { const b = await error.context?.json?.(); code = b?.error || code; } catch { /* ignore */ }
      return { ok: false, error: code };
    }
    if (!data?.payment_url) return { ok: false, error: "BAD_RESPONSE" };
    return { ok: true, url: data.payment_url, paymentId: data.payment_id };
  } catch { return { ok: false, error: "NETWORK" }; }
}

/** وضعیت یک پرداخت — فقط از دیتابیس (نه از آدرس برگشتی). */
export async function getPaymentStatus(paymentId) {
  try {
    const { sb } = await import("./supabase-client.js");
    const { data, error } = await sb.rpc("my_payment_status", { p_payment: paymentId });
    if (error) throw error;
    return data || { status: "unknown" };
  } catch { return { status: "unknown" }; }
}

/** درخواست بررسی مجدد یک پرداختِ در انتظار (سرور از درگاه می‌پرسد). */
export async function recheckPayment(paymentId) {
  try {
    const { sb } = await import("./supabase-client.js");
    const { data, error } = await sb.functions.invoke("payment-verify", { body: { payment_id: paymentId } });
    if (error) return null;
    return data?.outcome || null;
  } catch { return null; }
}

/* ---- تحلیل‌های Pro: محاسبه و بررسی دسترسی سمت سرور (RPC) ---- */
async function proRpc(fn, args) {
  if (previewModeActive) return { data: null, error: { code: "PREVIEW" } };
  const { sb } = await import("./supabase-client.js");
  const { data, error } = await sb.rpc(fn, args);
  if (error) {
    const msg = String(error.message || "");
    const code = error.code === "PT402" || msg.includes("PRO_REQUIRED") ? "PRO_REQUIRED"
      : error.code === "PT401" || msg.includes("AUTH_REQUIRED") ? "AUTH_REQUIRED"
      : error.code === "PT404" || msg.includes("NOT_FOUND") ? "NOT_FOUND" : "ERROR";
    return { data: null, error: { code } };
  }
  return { data, error: null };
}
export const rpcClassPerformance = () => proRpc("class_performance_analysis");
export const rpcStudentProgress = (studentId) => proRpc("student_progress", { p_student: studentId });
export const rpcStudentTrend = (studentId, subjectId, ranges) =>
  proRpc("student_trend", { p_student: studentId, p_subject: subjectId, p_ranges: ranges });

/** برای اولیا: آیا معلمِ فرزندشان اشتراک معتبر دارد؟ */
export async function refreshParentPro() {
  const before = JSON.stringify(parentProCache);
  try {
    const { sb } = await import("./supabase-client.js");
    const { data, error } = await sb.rpc("parent_pro_status");
    if (error) throw error;
    parentProCache = { linked: !!data?.linked, active: !!data?.active };
  } catch (err) {
    console.error("ClassPilot: could not read parent access status (is pro-setup.sql run?)", err);
    parentProCache = { linked: false, active: false };
  }
  return before !== JSON.stringify(parentProCache);
}

/* ================================================================
   LOAD EVERYTHING — called once right after loadProfile() succeeds.
   ================================================================ */
export async function loadAllCollections() {
  if (previewModeActive) { applyPreviewCollections(); return; }
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");

  const [students, groups, attendance, evaluations, homework, discipline, labs, tasks, settings] = await Promise.all([
    fetchAll(sb, "students", teacherId),
    fetchAll(sb, "groups", teacherId),
    fetchAll(sb, "attendance", teacherId),
    fetchAll(sb, "evaluations", teacherId),
    fetchAll(sb, "homework", teacherId),
    fetchAll(sb, "discipline", teacherId),
    fetchAll(sb, "labs", teacherId),
    fetchAll(sb, "tasks", teacherId),
    sb.from("teacher_settings").select("*").eq("teacher_id", teacherId).maybeSingle(),
  ]);

  const check = (res, label) => { if (res.error) console.error(`ClassPilot: failed to load "${label}"`, res.error); return res.data || []; };

  studentsCache = check(students, "students").map(dbToStudent);
  groupsCache = check(groups, "groups").map(dbToGroup);
  attendanceCache = check(attendance, "attendance").map(dbToAttendance);
  evaluationsCache = check(evaluations, "evaluations").map(dbToEvaluation);
  homeworkCache = check(homework, "homework").map(dbToHomework);
  disciplineCache = check(discipline, "discipline").map(dbToDiscipline);
  labsCache = check(labs, "labs").map(dbToLab);
  tasksCache = check(tasks, "tasks").map(dbToTask);
  markAllSynced();

  const settingsRow = settings.data;
  settingsCache = {
    generalNotes: settingsRow?.general_notes || "",
    schedule: (settingsRow?.schedule && Object.keys(settingsRow.schedule).length) ? settingsRow.schedule : defaultSchedule(),
    annualPlan: settingsRow?.annual_plan || {},
  };
  await refreshSubscription();
}

/* ================================================================
   PARENT — loads whatever RLS allows a parent to see (their linked
   children only) into the SAME caches used above, so the existing
   report-building logic (reports.js) works unchanged for parents too.
   ================================================================ */
export async function loadParentData() {
  if (previewModeActive) { applyPreviewCollections(); return; }
  const { sb } = await import("./supabase-client.js");
  // No .eq("teacher_id", …) filters here on purpose — RLS alone decides
  // what a parent account is allowed to see (their linked children only).
  const [students, attendance, evaluations, homework, discipline] = await Promise.all([
    fetchAll(sb, "students", null),
    fetchAll(sb, "attendance", null),
    fetchAll(sb, "evaluations", null),
    fetchAll(sb, "homework", null),
    fetchAll(sb, "discipline", null),
  ]);
  const check = (res, label) => { if (res.error) console.error(`ClassPilot: failed to load "${label}" for parent`, res.error); return res.data || []; };

  studentsCache = check(students, "students").map(dbToStudent);
  attendanceCache = check(attendance, "attendance").map(dbToAttendance);
  evaluationsCache = check(evaluations, "evaluations").map(dbToEvaluation);
  homeworkCache = check(homework, "homework").map(dbToHomework);
  disciplineCache = check(discipline, "discipline").map(dbToDiscipline);
  await refreshParentPro();
}

/** اولیا با «کد ملی + کد دعوت» (که معلم به او می‌دهد) به فرزندش وصل می‌شود —
    تابع سمت سرور جست‌وجو و بررسی را انجام می‌دهد (parent-code-setup.sql). */
export async function addChildByNationalId(nationalId, parentCode) {
  const { sb } = await import("./supabase-client.js");
  const { data, error } = await sb.rpc("link_child_to_parent", { p_national_id: nationalId, p_code: parentCode });
  if (error) throw error;
  if (!data.success) throw new Error(data.error || "کد ملی یا کد دعوت اشتباه است.");
  return data;
}

/** بعد از افزودن دانش‌آموز جدید، کد دعوتش را دیتابیس می‌سازد؛ لیست را دوباره
    می‌خوانیم تا کد فوراً نشان داده شود. */
export async function refreshStudents() {
  if (previewModeActive) return;
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");
  const { data, error } = await sb.from("students").select("*").eq("teacher_id", teacherId);
  if (error) { console.error("ClassPilot: failed to refresh students", error); return; }
  studentsCache = (data || []).map(dbToStudent);
  markSynced("students", studentsCache);
}

/** اگه اولیا اشتباهی به یه دانش‌آموز وصل شدن (مثلاً معلم کد ملی رو
    اشتباه یا زیر کلاس اشتباه ثبت کرده بود)، خودشون می‌تونن این ارتباط
    رو قطع کنن — بدون نیاز به دخالت هیچ معلمی. */
export async function unlinkChild(studentId) {
  const { sb } = await import("./supabase-client.js");
  const { data, error } = await sb.rpc("unlink_child_from_parent", { p_student_id: studentId });
  if (error) throw error;
  if (!data.success) throw new Error(data.error || "قطع ارتباط ناموفق بود.");
  return data;
}

/** برنامه‌ی فردا — معلم می‌نویسه (مثلاً «امتحان املا»)، والدینِ همون
    کلاس هم می‌تونن ببیننش. برخلاف «کارهای امروز» که کاملاً خصوصیه. */
let previewTomorrowPlanText = "";

export async function getTomorrowPlan() {
  if (previewModeActive) return previewTomorrowPlanText;
  const { tomorrowISO } = await import("../utils/jalali.js");
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");
  const { data, error } = await sb.from("daily_plans").select("text").eq("teacher_id", teacherId).eq("plan_date", tomorrowISO()).maybeSingle();
  if (error) { console.error("ClassPilot: could not load tomorrow's plan", error); return ""; }
  return data?.text || "";
}

export async function setTomorrowPlan(text) {
  if (previewModeActive) { previewTomorrowPlanText = text.trim(); return; }
  const { tomorrowISO } = await import("../utils/jalali.js");
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");
  const trimmed = text.trim();
  if (!trimmed) {
    const { error } = await sb.from("daily_plans").delete().eq("teacher_id", teacherId).eq("plan_date", tomorrowISO());
    if (error) throw error;
    return;
  }
  const { error } = await sb.from("daily_plans").upsert({ teacher_id: teacherId, plan_date: tomorrowISO(), text: trimmed }, { onConflict: "teacher_id,plan_date" });
  if (error) throw error;
}

/** برای اولیا — برنامه‌ی فردای معلمِ فرزندشون رو می‌بینن (اگه معلم
    چیزی نوشته باشه). RLS خودش تضمین می‌کنه فقط برنامه‌ی معلمِ خودِ
    فرزندشون قابل‌دیدن باشه، نه هر معلم دیگری. */
export async function loadChildTomorrowPlan(teacherId) {
  if (previewModeActive) return previewTomorrowPlanText;
  const { tomorrowISO } = await import("../utils/jalali.js");
  const { sb } = await import("./supabase-client.js");
  const { data, error } = await sb.from("daily_plans").select("text").eq("teacher_id", teacherId).eq("plan_date", tomorrowISO()).maybeSingle();
  if (error) { console.error("ClassPilot: could not load child's tomorrow plan", error); return ""; }
  return data?.text || "";
}

/* ================================================================
   RESET (Settings → "start over") — deletes every row this teacher
   owns across every table, then clears all local caches.
   ================================================================ */
export async function resetEverything() {
  const teacherId = await requireUserId();
  const { sb } = await import("./supabase-client.js");
  const tables = ["attendance", "evaluations", "homework", "discipline", "labs", "tasks", "parent_links", "students", "groups", "teacher_settings"];
  for (const table of tables) {
    const { error } = await sb.from(table).delete().eq("teacher_id", teacherId);
    if (error) console.error(`ClassPilot: failed to clear "${table}" during reset`, error);
  }
  // Also clear the class-specific profile fields so isSetupComplete() goes
  // false and the teacher lands back on Setup to build the new class —
  // exactly what the confirmation dialog promises.
  const { error: profileError } = await sb.from("profiles")
    .update({ school_name: null, grade: null, class_name: null, academic_year: null })
    .eq("id", teacherId);
  if (profileError) console.error("ClassPilot: failed to clear profile during reset", profileError);

  studentsCache = []; groupsCache = []; attendanceCache = []; evaluationsCache = [];
  homeworkCache = []; disciplineCache = []; labsCache = []; tasksCache = [];
  markAllSynced();
  settingsCache = { generalNotes: "", schedule: defaultSchedule(), annualPlan: {} };
  profileCache = profileCache ? { ...profileCache, schoolName: "", grade: "", className: "", academicYear: "" } : null;
}

/* ================================================================
   BACKUP / RESTORE — exports a snapshot of everything currently
   loaded. (Restoring a backup back into the shared database is a
   bigger, separate feature — not built yet; importBackup() says so
   clearly rather than silently doing nothing.)
   ================================================================ */
export function exportBackup() {
  return {
    app: "ClassPilot", exportedAt: new Date().toISOString(),
    data: {
      profile: profileCache, students: studentsCache, groups: groupsCache,
      attendance: attendanceCache, evaluations: evaluationsCache, homework: homeworkCache,
      discipline: disciplineCache, labs: labsCache, tasks: tasksCache,
      generalNotes: settingsCache.generalNotes, schedule: settingsCache.schedule, annual: settingsCache.annualPlan,
      reportTemplates: getReportTemplates(),
    },
  };
}

export function importBackup() {
  throw new Error("بازیابی از فایل پشتیبان برای حساب‌های آنلاین هنوز پشتیبانی نمی‌شود — این ویژگی به‌زودی اضافه می‌شود.");
}
