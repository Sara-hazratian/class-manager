/* ============================================================
   REPORTS (rewritten again per feedback) —
   Descriptive text is now grouped by the ACTUAL page range the
   teacher recorded at evaluation time (see evaluations.js), not
   guessed from the calendar month. A teacher reviewing Mehr's
   material in Aban no longer produces a wrong/misleading
   descriptive sentence — each distinct range evaluated gets its
   own sentence, so the report can say e.g. "learned pages 1–3
   well, but needs practice on pages 4–6" within the same subject.
   ============================================================ */
import { getStudents, getEvaluations, getAttendance, getDiscipline, getHomework, getProfile, getReportTemplates, setReportTemplates, SUBJECTS } from "../data/store.js";
import { $, $$, toast, esc } from "../core/ui.js";
import { fa, termOf, toJalali, fromJalali, isoToDate, formatJalaliLong, formatJalali, todayISO, JMONTHS, currentAcademicYearRange } from "../utils/jalali.js";
import { dateToISO, earliestAllowedISO, pickDate } from "../utils/datepicker.js";
import { registerTitle, onViewChange } from "../core/router.js";

registerTitle("reports", "گزارش‌ها");

const SCORE = { excellent: 4, good: 3, acceptable: 2, "needs-improvement": 1 };
const LABEL = { 4: "خیلی خوب", 3: "خوب", 2: "قابل قبول", 1: "نیازمند به تلاش" };
const TEMPLATE_LEVELS = [
  { id: "needs-improvement", label: "نیازمند به تلاش" },
  { id: "acceptable", label: "قابل قبول" },
  { id: "good", label: "خوب" },
  { id: "excellent", label: "خیلی خوب" },
];
const DEFAULT_TEMPLATES = {
  excellent: "دانش‌آموز {student} {topic} را با تسلط یاد گرفته و در فعالیت‌های کلاسی مشارکت فعال دارد.",
  good: "دانش‌آموز {student} {topic} را خوب یاد گرفته و در بیشتر فعالیت‌ها شرکت می‌کند.",
  acceptable: "دانش‌آموز {student} در {topic} پیشرفت قابل قبولی داشته، اما به تمرین بیشتر نیاز دارد.",
  "needs-improvement": "دانش‌آموز {student} در {topic} به تمرین و پشتیبانی بیشتری نیاز دارد.",
};

const MONTH_KEY_BY_JM = { 7: "mehr", 8: "aban", 9: "azar", 10: "dey", 11: "bahman", 12: "esfand", 1: "farvardin", 2: "ordibehesht", 3: "khordad" };
export const ACADEMIC_MONTHS = [["mehr","مهر"],["aban","آبان"],["azar","آذر"],["dey","دی"],["bahman","بهمن"],["esfand","اسفند"],["farvardin","فروردین"],["ordibehesht","اردیبهشت"],["khordad","خرداد"]];

function currentJalaliMonthStartISO() {
  const { jy, jm } = toJalali(new Date());
  return dateToISO(fromJalali(jy, jm, 1));
}
let customStartISO = currentJalaliMonthStartISO();
let customEndISO = todayISO();

/* ---------- date-range filters ---------- */
function inWeek(iso) {
  const d = isoToDate(iso), today = new Date(); today.setHours(0,0,0,0);
  const start = new Date(today); start.setDate(start.getDate() - 6);
  return d >= start && d <= today;
}
function inTerm(iso, term) { return termOf(isoToDate(iso)) === term; }
function inMonth(iso, monthKey) { return MONTH_KEY_BY_JM[toJalali(isoToDate(iso)).jm] === monthKey; }

function matchesPeriod(iso, period, monthKey, dateRange) {
  if (period === null || period === undefined || period === "all") return true; // همه — بدون فیلتر تاریخ
  if (period === "current-year") { const r = currentAcademicYearRange(); return iso >= r.start && iso <= r.end; }
  if (period === "custom") return Boolean(dateRange?.start && dateRange?.end && iso >= dateRange.start && iso <= dateRange.end);
  if (period === "daily") return iso === todayISO();
  if (period === "weekly") return inWeek(iso);
  if (period === "monthly") return inMonth(iso, monthKey);
  if (period === "term1") return inTerm(iso, 1);
  return inTerm(iso, 2);
}

function periodLabel(period, monthKey, dateRange) {
  if (period === "daily") return "امروز";
  if (period === "custom" && dateRange) return `از ${formatJalali(isoToDate(dateRange.start))} تا ${formatJalali(isoToDate(dateRange.end))}`;
  if (period === "weekly") return "هفته اخیر (۷ روز گذشته)";
  if (period === "monthly") return `ماه ${ACADEMIC_MONTHS.find(m => m[0] === monthKey)?.[1] || monthKey}`;
  if (period === "term1") return "نیمسال اول (مهر تا دی)";
  return "نیمسال دوم (بهمن تا خرداد)";
}

function clampLevel(avg) { return Math.max(1, Math.min(4, Math.round(avg))); }

/* ---------- descriptive text, informed by the page range recorded on the evaluation itself ---------- */
function formatTopic(subjectName, pageFrom, pageTo, topic) {
  // اگر معلم اسم مبحث را ثبت کرده، همان در گزارش می‌آید و صفحه‌ها به‌صورت توضیح کنارش.
  if (topic) {
    const pages = pageFrom && pageTo ? ` (صفحه ${fa(pageFrom)} تا ${fa(pageTo)} کتاب ${subjectName})`
      : pageFrom ? ` (صفحه ${fa(pageFrom)} به بعد کتاب ${subjectName})` : ` درس ${subjectName}`;
    return `مبحث «${topic}»${pages}`;
  }
  if (pageFrom && pageTo) return `صفحه ${fa(pageFrom)} تا ${fa(pageTo)} کتاب ${subjectName}`;
  if (pageFrom) return `صفحه ${fa(pageFrom)} به بعد کتاب ${subjectName}`;
  return `درس ${subjectName}`;
}
function describe(studentName, subject, avg, pageFrom, pageTo, topic) {
  const rounded = clampLevel(avg);
  const level = TEMPLATE_LEVELS[rounded - 1].id;
  const saved = getReportTemplates();
  const customTemplate = saved[subject.id]?.[level] || saved.general?.[level];
  const template = typeof customTemplate === "string" ? customTemplate : DEFAULT_TEMPLATES[level];
  const values = {
    student: studentName,
    subject: subject.name,
    topic: formatTopic(subject.name, pageFrom, pageTo, topic),
  };
  const text = template.replace(/\{(student|subject|topic)\}/g, (_, key) => values[key]);
  return { label: LABEL[rounded], text };
}

function monthlyProgressFor(studentId) {
  const current = toJalali(new Date());
  const previous = current.jm === 1
    ? { jy: current.jy - 1, jm: 12 }
    : { jy: current.jy, jm: current.jm - 1 };
  const evaluations = getEvaluations().filter(e => e.studentId === studentId);
  const averageFor = bucket => {
    const records = evaluations.filter(e => {
      const { jy, jm } = toJalali(isoToDate(e.date));
      return jy === bucket.jy && jm === bucket.jm;
    });
    return records.length
      ? records.reduce((sum, item) => sum + (SCORE[item.level] || 0), 0) / records.length
      : null;
  };
  const currentAverage = averageFor(current);
  const previousAverage = averageFor(previous);
  return {
    currentLabel: `${JMONTHS[current.jm - 1]} ${fa(current.jy)}`,
    previousLabel: `${JMONTHS[previous.jm - 1]} ${fa(previous.jy)}`,
    currentAverage,
    previousAverage,
    change: currentAverage === null || previousAverage === null
      ? null
      : Math.round((currentAverage - previousAverage) * 25),
  };
}

/* ---------- attendance, grouped by the real months present in the filtered data ---------- */
function groupAttendanceByMonth(records) {
  const groups = {};
  records.forEach(r => {
    const { jy, jm } = toJalali(isoToDate(r.date));
    const key = `${jy}-${jm}`;
    if (!groups[key]) groups[key] = { jy, jm, label: JMONTHS[jm - 1], present: 0, absentDates: [], lateEntries: [], leftDates: [] };
    const g = groups[key];
    if (r.status === "present") {
      g.present++;
      if (r.lateMinutes != null) g.lateEntries.push(`${formatJalali(isoToDate(r.date))}${r.lateMinutes ? ` (${fa(r.lateMinutes)} دقیقه)` : ""}`);
      if (r.earlyExit) g.leftDates.push(formatJalali(isoToDate(r.date)));
    } else if (r.status === "absent") {
      g.absentDates.push(formatJalali(isoToDate(r.date)));
    }
  });
  return Object.values(groups).sort((a, b) => a.jy - b.jy || a.jm - b.jm);
}

/* ---------- group a subject's evaluations by the ACTUAL page range recorded on each one ---------- */
function groupByRange(evaluations) {
  const groups = {};
  evaluations.forEach(e => {
    const topic = (e.topic || "").trim();
    const key = `${topic}|${e.pageFrom ?? "x"}-${e.pageTo ?? "x"}`;
    if (!groups[key]) groups[key] = { pageFrom: e.pageFrom || null, pageTo: e.pageTo || null, topic, items: [] };
    groups[key].items.push(e);
  });
  return Object.values(groups).sort((a, b) => (a.pageFrom || 0) - (b.pageFrom || 0));
}

/* ---------- build one student's report ---------- */
export function buildStudentReport(studentId, period, monthKey, dateRange) {
  const student = getStudents().find(s => s.id === studentId);
  if (!student) return null;

  const evs = getEvaluations().filter(e => e.studentId === studentId && matchesPeriod(e.date, period, monthKey, dateRange));
  const subjectRows = SUBJECTS.map(s => {
    const list = evs.filter(e => e.subjectId === s.id);
    if (!list.length) return null;
    const avg = list.reduce((sum, e) => sum + (SCORE[e.level] || 0), 0) / list.length;

    const ranges = groupByRange(list).map(g => {
      const rAvg = g.items.reduce((sum, e) => sum + (SCORE[e.level] || 0), 0) / g.items.length;
      return { pageFrom: g.pageFrom, pageTo: g.pageTo, topic: g.topic, count: g.items.length, avg: rAvg, ...describe(student.name, s, rAvg, g.pageFrom, g.pageTo, g.topic) };
    });

    return { subject: s, count: list.length, avg, label: LABEL[clampLevel(avg)], ranges };
  }).filter(Boolean);

  const classAttendance = getAttendance().filter(a => matchesPeriod(a.date, period, monthKey, dateRange));
  const studentAttendance = classAttendance.filter(a => a.studentId === studentId);
  const studentAttendanceDates = new Set(studentAttendance.map(a => a.date));
  const attRecords = [
    ...studentAttendance,
    ...[...new Set(classAttendance.map(a => a.date))]
      .filter(date => !studentAttendanceDates.has(date))
      .map(date => ({ studentId, date, status: "present", lateMinutes: null, earlyExit: false, exit: "" })),
  ];
  const attendanceByMonth = groupAttendanceByMonth(attRecords);

  const disciplineRecords = getDiscipline()
    .filter(d => d.studentId === studentId && matchesPeriod(d.date, period, monthKey, dateRange))
    .sort((a, b) => a.date.localeCompare(b.date));

  // تکالیف: برای هر درس تعداد «انجام شده / ناقص / انجام نشده» + تاریخ‌های انجام‌نشده
  const hwRecords = getHomework().filter(h => h.studentId === studentId && matchesPeriod(h.date, period, monthKey, dateRange));
  const homeworkRows = SUBJECTS.map(sub => {
    const list = hwRecords.filter(h => h.subjectId === sub.id);
    if (!list.length) return null;
    const missed = list.filter(h => h.status === "not-completed").sort((a, b) => a.date.localeCompare(b.date));
    return {
      subject: sub, total: list.length,
      done: list.filter(h => h.status === "completed").length,
      partial: list.filter(h => h.status === "partial").length,
      missed: missed.length,
      missedDates: missed.map(h => formatJalali(isoToDate(h.date))),
    };
  }).filter(Boolean);

  // مباحثی که میانگین‌شان ضعیف است (قابل قبول یا پایین‌تر) — با نام درس و مبحث
  const weakTopics = subjectRows.flatMap(r => r.ranges.filter(g => g.avg < 2.5).map(g => ({
    subjectName: r.subject.name, label: g.label, text: formatTopic(r.subject.name, g.pageFrom, g.pageTo, g.topic),
  })));

  const overall = subjectRows.length ? subjectRows.reduce((s, r) => s + r.avg, 0) / subjectRows.length : null;
  const monthlyProgress = monthlyProgressFor(studentId);
  const recommendations = [];
  if (weakTopics.length) recommendations.push(`برای ${weakTopics.map(topic => `«${topic.text}» (${topic.subjectName})`).join("، ")} تمرین کوتاه و مرور مرحله‌ای در نظر بگیرید.`);
  if (monthlyProgress.change !== null && monthlyProgress.change < 0) recommendations.push("برای شناسایی علت افت عملکرد این ماه، یک گفت‌وگوی کوتاه و ارزشیابی تکوینی پیشنهاد می‌شود.");
  if (homeworkRows.some(row => row.missed > 0)) recommendations.push("تکالیف انجام‌نشده را با دانش‌آموز مرور کنید و حجم تمرین را متناسب با نیاز او تنظیم کنید.");
  if (attendanceByMonth.some(month => month.absentDates.length > 0 || month.lateEntries.length > 0)) recommendations.push("غیبت‌ها و تأخیرهای ثبت‌شده را پیگیری کنید تا پیوستگی یادگیری حفظ شود.");
  if (!recommendations.length && subjectRows.length) recommendations.push("تمرین‌های متنوع و فرصت مشارکت کلاسی را ادامه دهید تا آموخته‌ها تثبیت شود.");
  return { student, subjectRows, attendanceByMonth, disciplineRecords, homeworkRows, weakTopics, overall, monthlyProgress, recommendations };
}

/* ---------- rendering ---------- */
export function renderStudentReportHTML(data) {
  if (!data.subjectRows.length && !data.attendanceByMonth.length && !data.disciplineRecords.length && !(data.homeworkRows || []).length) {
    return `<h3>${esc(data.student.name)}</h3><p style="font-size:13.5px;color:var(--color-ink-soft);margin-top:8px">برای این بازه هنوز اطلاعاتی ثبت نشده است.</p>`;
  }

  const strengths = data.subjectRows.filter(r => r.avg >= 3.5).map(r => r.subject.name);
  const needsWork = data.subjectRows.filter(r => r.avg < 2.5).map(r => r.subject.name);
  const allDescriptions = data.subjectRows.flatMap(r => r.ranges);
  const progress = data.monthlyProgress;
  const narrativeParts = [];
  if (strengths.length) narrativeParts.push(`در ${strengths.join("، ")} عملکرد خوبی داشته است.`);
  if (needsWork.length) narrativeParts.push(`برای تقویت ${needsWork.join("، ")} به تمرین هدفمند نیاز دارد.`);
  if (progress.change !== null) narrativeParts.push(`عملکرد کلی نسبت به ${progress.previousLabel} ${progress.change > 0 ? `${fa(progress.change)}٪ بهتر` : progress.change < 0 ? `${fa(Math.abs(progress.change))}٪ کمتر` : "بدون تغییر"} شده است.`);

  const attendanceHTML = data.attendanceByMonth.length ? data.attendanceByMonth.map(m => `
    <p style="margin-bottom:6px;font-size:13.5px">
      <strong>${m.label}:</strong>
      حاضر ${fa(m.present)} روز
      ${m.absentDates.length ? ` · ${fa(m.absentDates.length)} بار غیبت (${m.absentDates.join("، ")})` : ""}
      ${m.lateEntries.length ? ` · ${fa(m.lateEntries.length)} بار تأخیر (${m.lateEntries.join("، ")})` : ""}
      ${m.leftDates.length ? ` · ${fa(m.leftDates.length)} بار خروج زودتر (${m.leftDates.join("، ")})` : ""}
    </p>`).join("") : `<p style="font-size:13px;color:var(--color-ink-faint)">حضوری برای این بازه ثبت نشده است.</p>`;

  const homeworkHTML = (data.homeworkRows || []).length ? `
    <div class="eval-table-wrap" style="margin-bottom:8px">
      <table class="eval-table">
        <thead><tr><th>درس</th><th>انجام شده</th><th>ناقص</th><th>انجام نشده</th></tr></thead>
        <tbody>${data.homeworkRows.map(r => `<tr><td>${r.subject.name}</td><td>${fa(r.done)}</td><td>${fa(r.partial)}</td><td>${fa(r.missed)}</td></tr>`).join("")}</tbody>
      </table>
    </div>
    ${data.homeworkRows.filter(r => r.missed).map(r => `<p style="font-size:12.5px;color:var(--color-ink-soft);margin-bottom:3px">${r.subject.name} — انجام نشده: ${r.missedDates.join("، ")}</p>`).join("")}`
    : `<p style="font-size:13px;color:var(--color-ink-faint)">تکلیفی برای این بازه ثبت نشده است.</p>`;

  const disciplineHTML = data.disciplineRecords.length ? `
    <ul style="padding-inline-start:18px;list-style:disc">
      ${data.disciplineRecords.map(d => `<li style="margin-bottom:4px;font-size:13px">
        <span class="chip ${d.type === "positive" ? "chip--excellent" : "chip--danger"}">${d.type === "positive" ? "مثبت" : "تذکر"}</span>
        ${formatJalali(isoToDate(d.date))} — ${esc(d.description)}</li>`).join("")}
    </ul>` : `<p style="font-size:13px;color:var(--color-ink-faint)">موردی ثبت نشده است.</p>`;

  return `
    <h3>${esc(data.student.name)}</h3>
    ${data.overall !== null ? `<p style="margin:8px 0 14px"><strong>ارزیابی کلی:</strong> ${LABEL[clampLevel(data.overall)]}</p>` : ""}
    <section class="report-insight">
      <p><strong>پیشرفت نسبت به ماه قبل:</strong>
        ${progress.currentAverage === null
          ? `برای ${progress.currentLabel} هنوز ارزشیابی ثبت نشده است.`
          : progress.previousAverage === null
            ? `ارزیابی ${progress.currentLabel} ثبت شده؛ برای مقایسه با ماه قبل داده‌ی کافی وجود ندارد.`
            : `${progress.change > 0 ? "↑" : progress.change < 0 ? "↓" : "→"} ${fa(Math.abs(progress.change))}٪ نسبت به ${progress.previousLabel} (${fa(Math.round(progress.previousAverage * 25))}٪ ← ${fa(Math.round(progress.currentAverage * 25))}٪)`}
      </p>
    </section>

    ${data.subjectRows.length ? `
      <div class="eval-table-wrap" style="margin-bottom:16px">
        <table class="eval-table">
          <thead><tr><th>درس</th><th>سطح کلی</th><th>تعداد ارزشیابی</th></tr></thead>
          <tbody>${data.subjectRows.map(r => `<tr><td>${r.subject.name}</td><td>${r.label}</td><td>${fa(r.count)}</td></tr>`).join("")}</tbody>
        </table>
      </div>
      ${strengths.length ? `<p style="margin-bottom:6px"><strong>نقاط قوت:</strong> ${strengths.join("، ")}</p>` : ""}
      ${needsWork.length ? `<p style="margin-bottom:6px"><strong>نیازمند به تلاش:</strong> ${needsWork.join("، ")}</p>` : ""}
      <p style="margin:12px 0 6px"><strong>مباحثی که ضعیف بوده است:</strong></p>
      ${(data.weakTopics || []).length ? `<ul style="padding-inline-start:18px;list-style:disc;margin-bottom:12px">
        ${data.weakTopics.map(w => `<li style="margin-bottom:4px;font-size:13.5px">${esc(w.subjectName)} — ${esc(w.text)} · ${w.label}</li>`).join("")}
      </ul>` : `<p style="font-size:13px;color:var(--color-ink-faint);margin-bottom:12px">در این بازه مبحث ضعیفی ثبت نشده است.</p>`}
      <p style="margin:12px 0 6px"><strong>توصیف عملکرد به تفکیک مبحث ارزشیابی‌شده:</strong></p>
      <ul style="padding-inline-start:18px;list-style:disc;margin-bottom:16px">
        ${allDescriptions.map(r => `<li style="margin-bottom:5px;font-size:13.5px;color:var(--color-ink-soft)">${esc(r.text)}</li>`).join("")}
      </ul>` : ""}

    <section class="report-insight">
      <p><strong>متن توصیفی پیشنهادی برای کارنامه</strong></p>
      <p>${esc(narrativeParts.join(" ") || "برای نوشتن متن توصیفی، ابتدا ارزشیابی دانش‌آموز را ثبت کنید.")}</p>
    </section>
    ${data.recommendations.length ? `
      <section class="report-insight">
        <p><strong>پیشنهاد برای بهبود عملکرد</strong></p>
        <ul>${data.recommendations.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
      </section>` : ""}

    <p style="margin-bottom:6px"><strong>حضور و غیاب:</strong></p>
    ${attendanceHTML}

    <p style="margin:12px 0 6px"><strong>تکالیف:</strong></p>
    ${homeworkHTML}

    <p style="margin:12px 0 6px"><strong>انضباط:</strong></p>
    ${disciplineHTML}
  `;
}

const GRADE_LABELS = { grade1: "پایه اول", grade2: "پایه دوم", grade3: "پایه سوم", grade4: "پایه چهارم", grade5: "پایه پنجم", grade6: "پایه ششم" };

export function buildLetterhead(profile, studentName) {
  if (!profile) return "";
  return `
    <div class="report-letterhead">
      <img class="report-letterhead__logo" src="icons/tak-madeh-icon.png" alt="تک ماده" />
      <div>
        <p class="report-letterhead__school">${esc(profile.schoolName) || ""}</p>
        <p class="report-letterhead__meta">${studentName ? `دانش‌آموز: ${esc(studentName)} · ` : ""}${esc(profile.fullName) || ""} · ${GRADE_LABELS[profile.grade] || ""} ${profile.className ? "· کلاس " + esc(profile.className) : ""} ${profile.academicYear ? "· سال تحصیلی " + esc(profile.academicYear) : ""}</p>
      </div>
    </div>`;
}

function renderReport() {
  const box = $("#report-preview"); if (!box) return;
  const scope = $("#rp-scope")?.value || "student";
  const period = $("#rp-period")?.value || "term1";
  const monthKey = $("#rp-month")?.value;
  const dateRange = { start: customStartISO, end: customEndISO };

  const students = scope === "class" ? getStudents() : [getStudents().find(s => s.id === $("#rp-student")?.value)].filter(Boolean);
  if (!students.length) { box.innerHTML = `<p class="empty-state empty-state--inline">ابتدا از صفحه‌ی «دانش‌آموزان» دانش‌آموزان کلاس را اضافه کنید.</p>`; return; }

  const profile = getProfile();
  const letterhead = buildLetterhead(profile);

  const header = `
    <p style="font-family:var(--font-mono);font-size:12px;color:var(--color-ink-faint);margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--color-border)">
      ${periodLabel(period, monthKey, dateRange)} · تاریخ صدور: ${formatJalaliLong(isoToDate(todayISO()))}
    </p>`;

  const sections = students.map(s => buildStudentReport(s.id, period, monthKey, dateRange)).filter(Boolean)
    .map(data => `<div class="report-student-section">${renderStudentReportHTML(data)}</div>`);
  box.innerHTML = letterhead + header + sections.join("");
}

function populateReportTemplateForm() {
  const subjectSelect = $("#report-template-subject");
  if (!subjectSelect.dataset.filled) {
    subjectSelect.innerHTML = `<option value="general">متن عمومی همه‌ی درس‌ها</option>` +
      SUBJECTS.map(subject => `<option value="${subject.id}">${esc(subject.name)}</option>`).join("");
    subjectSelect.dataset.filled = "1";
  }
  const category = subjectSelect.value || "general";
  const saved = getReportTemplates();
  const fallback = saved.general || DEFAULT_TEMPLATES;
  TEMPLATE_LEVELS.forEach(level => {
    const value = saved[category]?.[level.id] || fallback[level.id] || DEFAULT_TEMPLATES[level.id];
    $(`#report-template-${level.id}`).value = value;
  });
  $("#report-template-status").textContent = "";
}

function saveReportTemplateForm(event) {
  event.preventDefault();
  const category = $("#report-template-subject").value || "general";
  const templates = getReportTemplates();
  templates[category] = Object.fromEntries(TEMPLATE_LEVELS.map(level => [
    level.id, $(`#report-template-${level.id}`).value.trim(),
  ]));
  try {
    setReportTemplates(templates);
    $("#report-template-status").textContent = "متن‌ها در همین مرورگر ذخیره شدند.";
    renderReport();
    toast("بانک متن‌های توصیفی ذخیره شد");
  } catch (error) {
    console.error("ClassPilot: report template save failed", error);
    const message = error.message || "ذخیره متن‌ها ناموفق بود.";
    $("#report-template-status").textContent = message;
    toast(message, "error");
  }
}

/* ---------- export ---------- */
function currentReportData() {
  const scope = $("#rp-scope")?.value || "student";
  const period = $("#rp-period")?.value || "term1";
  const monthKey = $("#rp-month")?.value;
  const dateRange = { start: customStartISO, end: customEndISO };
  const students = scope === "class" ? getStudents() : [getStudents().find(s => s.id === $("#rp-student")?.value)].filter(Boolean);
  return students.map(s => buildStudentReport(s.id, period, monthKey, dateRange)).filter(Boolean);
}

function exportExcel() {
  const rows = currentReportData();
  if (!rows.length) return;
  if (typeof XLSX === "undefined") {
    toast("کتابخانه‌ی اکسل هنوز کامل بارگذاری نشده — چند لحظه صبر کنید و دوباره تلاش کنید", "error");
    return;
  }

  // Sheet 1: evaluations — one row per (student, subject, page-range evaluated)
  const evalSheet = [["دانش‌آموز", "درس", "مبحث", "از صفحه", "تا صفحه", "سطح", "تعداد ارزشیابی"]];
  rows.forEach(r => {
    if (!r.subjectRows.length) { evalSheet.push([r.student.name, "—", "", "", "", "—", 0]); return; }
    r.subjectRows.forEach(sub => sub.ranges.forEach(rg => {
      evalSheet.push([r.student.name, sub.subject.name, rg.topic || "", rg.pageFrom || "", rg.pageTo || "", rg.label, rg.count]);
    }));
  });

  // Sheet 2: attendance — one row per (student, month)
  const attSheet = [["دانش‌آموز", "ماه", "روزهای حاضر", "تعداد غیبت", "تاریخ‌های غیبت", "تعداد تأخیر", "تاریخ‌های تأخیر"]];
  rows.forEach(r => {
    if (!r.attendanceByMonth.length) { attSheet.push([r.student.name, "—", 0, 0, "", 0, ""]); return; }
    r.attendanceByMonth.forEach(m => attSheet.push([
      r.student.name, m.label, m.present, m.absentDates.length, m.absentDates.join("، "), m.lateEntries.length, m.lateEntries.join("، "),
    ]));
  });

  // Sheet 3: discipline — one row per record
  const dpSheet = [["دانش‌آموز", "تاریخ", "نوع", "شرح"]];
  rows.forEach(r => {
    if (!r.disciplineRecords.length) { dpSheet.push([r.student.name, "—", "—", "—"]); return; }
    r.disciplineRecords.forEach(d => dpSheet.push([r.student.name, formatJalali(isoToDate(d.date)), d.type === "positive" ? "مثبت" : "تذکر", d.description]));
  });

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] }; // opens right-to-left in Excel

  const addSheet = (data, name, colWidths) => {
    const ws = XLSX.utils.aoa_to_sheet(data);
    ws["!cols"] = colWidths.map(w => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  addSheet(evalSheet, "ارزشیابی‌ها", [18, 14, 18, 9, 9, 16, 14]);
  addSheet(attSheet, "حضور و غیاب", [18, 10, 12, 12, 28, 12, 28]);
  addSheet(dpSheet, "انضباط", [18, 12, 10, 30]);

  XLSX.writeFile(wb, `classpilot-report-${todayISO()}.xlsx`);
  toast("فایل اکسل دانلود شد");
}

function exportPDF() { window.print(); }

/* ---------- init ---------- */
export function refreshReportSelectors() {
  const studentSel = $("#rp-student");
  const students = getStudents();
  const keep = studentSel.value;
  studentSel.innerHTML = students.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
  studentSel.value = students.some(s => s.id === keep) ? keep : (students[0]?.id || "");

  const monthSel = $("#rp-month");
  if (monthSel && !monthSel.dataset.filled) {
    monthSel.innerHTML = ACADEMIC_MONTHS.map(([key, label]) => `<option value="${key}">${label}</option>`).join("");
    monthSel.value = MONTH_KEY_BY_JM[toJalali(new Date()).jm];
    monthSel.dataset.filled = "1";
  }

  renderReport();
}

export function initReports() {
  const updatePeriodControls = () => {
    const period = $("#rp-period").value;
    $("#rp-month-picker").hidden = period !== "monthly";
    $("#rp-custom-range").hidden = period !== "custom";
    renderReport();
  };
  const updateCustomDateLabels = () => {
    $("#rp-date-from-label").textContent = formatJalaliLong(isoToDate(customStartISO));
    $("#rp-date-to-label").textContent = formatJalaliLong(isoToDate(customEndISO));
  };

  $("#rp-scope")?.addEventListener("change", () => {
    $("#rp-student-picker").hidden = $("#rp-scope").value !== "student";
    renderReport();
  });
  $("#rp-period")?.addEventListener("change", updatePeriodControls);
  $("#rp-date-from")?.addEventListener("click", () => {
    pickDate({
      selectedISO: customStartISO,
      minISO: earliestAllowedISO(),
      maxISO: todayISO(),
      onSelect: iso => {
        customStartISO = iso;
        if (customEndISO < iso) customEndISO = iso;
        updateCustomDateLabels();
        renderReport();
      },
    });
  });
  $("#rp-date-to")?.addEventListener("click", () => {
    pickDate({
      selectedISO: customEndISO,
      minISO: earliestAllowedISO(),
      maxISO: todayISO(),
      onSelect: iso => {
        customEndISO = iso;
        if (customStartISO > iso) customStartISO = iso;
        updateCustomDateLabels();
        renderReport();
      },
    });
  });
  $("#rp-month")?.addEventListener("change", renderReport);
  $("#rp-student")?.addEventListener("change", renderReport);

  $("#btn-export-excel")?.addEventListener("click", exportExcel);
  $("#btn-export-pdf")?.addEventListener("click", exportPDF);
  $("#btn-edit-report-templates")?.addEventListener("click", () => {
    populateReportTemplateForm();
    $("#modal-report-templates").showModal();
  });
  $("#report-template-subject")?.addEventListener("change", populateReportTemplateForm);
  $("#report-template-form")?.addEventListener("submit", saveReportTemplateForm);

  onViewChange(name => { if (name === "reports") refreshReportSelectors(); });
  updateCustomDateLabels();
  updatePeriodControls();
  refreshReportSelectors();
}
