/* ============================================================
   DASHBOARD — class stats, todo list, and general notes.
   ============================================================ */
import {
  getActiveStudents, getGeneralNotes, setGeneralNotes, getTasks, setTasks, uid,
} from "../data/store.js";
import { $, toast, debounce } from "../core/ui.js";
import { fa } from "../utils/jalali.js";
import { registerTitle, onViewChange } from "../core/router.js";
import { updateHeaderDate } from "../core/header.js";
import { todayAttendanceRate } from "./attendance.js";

registerTitle("dashboard", "داشبورد");

function renderStats() {
  $("#stat-students").textContent = fa(getActiveStudents().length);
  const rate = todayAttendanceRate();
  $("#stat-attendance").textContent = rate === null ? "—" : `${fa(rate)}٪`;
}

let todoItems = [];

function renderTodoList() {
  const ul = $("#todo-list");
  if (!ul) return;
  ul.innerHTML = "";
  if (!todoItems.length) {
    const empty = document.createElement("li");
    empty.className = "empty-state empty-state--inline";
    empty.textContent = "هنوز کاری اضافه نشده است.";
    ul.appendChild(empty);
  }
  todoItems.forEach((item, i) => {
    const li = document.createElement("li");
    li.className = `todo-list__item${item.done ? " is-done" : ""}`;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = item.done;
    checkbox.setAttribute("aria-label", `انجام شد: ${item.text}`);
    checkbox.addEventListener("change", () => {
      const next = todoItems.map((task, index) => index === i ? { ...task, done: checkbox.checked } : task);
      saveTodoItems(next, checkbox.checked ? "انجام شد" : "به فهرست برگشت");
    });
    const span = document.createElement("span");
    span.textContent = item.text;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "todo-list__del";
    btn.title = "حذف";
    btn.setAttribute("aria-label", "حذف");
    btn.textContent = "✕";
    btn.addEventListener("click", () => removeTodoItem(i));
    li.append(checkbox, span, btn);
    ul.appendChild(li);
  });
  const remaining = todoItems.filter(item => !item.done).length;
  $("#stat-todo-remaining").textContent = fa(remaining);
}

async function saveTodoItems(next, okMsg) {
  const prev = todoItems;
  const statusEl = $("#todo-status");
  todoItems = next;
  renderTodoList();
  try {
    await setTasks(next);
    statusEl.style.color = "var(--color-success)";
    statusEl.textContent = okMsg;
  } catch (err) {
    todoItems = prev;
    renderTodoList();
    console.error("todo list save failed:", err);
    const raw = err && (err.code ? err.code + " — " : "") + (err.message || err.details || "");
    statusEl.style.color = "var(--color-danger)";
    statusEl.textContent = "ذخیره ناموفق بود. دوباره تلاش کنید." + (raw ? ` (جزئیات فنی: ${String(raw).slice(0, 160)})` : "");
  }
}

function removeTodoItem(i) { saveTodoItems(todoItems.filter((_, k) => k !== i), "حذف شد"); }

const saveNotes = debounce(text => setGeneralNotes(text), 400);

export function renderDashboard() {
  updateHeaderDate();
  renderStats();
  todoItems = getTasks().map(task => ({ ...task }));
  renderTodoList();
  $("#dashboard-notes").value = getGeneralNotes();
}

export function initDashboard() {
  $("#todo-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const input = $("#todo-input");
    const text = input.value.replace(/\s+/g, " ").trim();
    if (!text) return;
    if (todoItems.some(item => item.text === text)) { input.value = ""; return; }
    if (todoItems.length >= 20) { toast("حداکثر ۲۰ مورد", "error"); return; }
    input.value = "";
    await saveTodoItems([...todoItems, { id: uid("task"), text, done: false }], "افزوده شد");
  });

  $("#dashboard-notes")?.addEventListener("input", e => saveNotes(e.target.value));

  onViewChange(name => { if (name === "dashboard") renderDashboard(); });
  document.addEventListener("data:changed", () => {
    if (!$("#view-dashboard").hidden) renderDashboard();
  });

  renderDashboard();
}
