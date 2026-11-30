/* tasktimes.js — Timed tasks. With Settings → Timed tasks on, a Daily task can say
 * how long it takes (its estimate, `est`, in minutes), and a Daily list marked
 * with the purple hourglass (`timed`) joins Timers as a list timer: its time
 * left is what its unchecked tasks take, so checking one off takes that much
 * off. Time remaining and est. finish count the list timers with the timers
 * (timers.js → timersRemaining). Daily tasks with the same name are one task
 * (checking one checks them all, lists.js), so they share an estimate, and a
 * task in two timed lists counts once in Time remaining. The setting only hides
 * all this: estimates and hourglasses stay, for when it's on again. */
import { escAttr, isMobileLayout, showToast } from './util.js';
import {
  isListActiveToday, listById, normTaskName, renderTodos, syncedTaskTargets, todoLists,
} from './lists.js';
import { formatMode } from './formats.js';
import { saveToLocal } from './persistence.js';
import { renderTimers, updateListTimers } from './timers.js';
import { goTab, showDesktopDaily } from './views.js';
import { overlayApp, overlayTab } from './overlay.js';

export let taskTimesOn = false;
export function setTaskTimesOn(v) { taskTimesOn = !!v; }

export const HOURGLASS_SVG = '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path class="hg-glass" d="M4.2 2H9.8C9.8 4.6 7.6 5.4 7.6 7C7.6 8.6 9.8 9.4 9.8 12H4.2C4.2 9.4 6.4 8.6 6.4 7C6.4 5.4 4.2 4.6 4.2 2Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M3.2 1.6H10.8M3.2 12.4H10.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><path class="hg-sand" d="M5.3 11.6C5.7 10.5 6.3 10 7 10S8.3 10.5 8.7 11.6Z" fill="currentColor"/></svg>';

const EST_MAX = 24 * 60;   // a task that takes longer than a day is a typo
const UNIT_MIN = '(?:m|min|mins|minutes?)';
const UNIT_H = '(?:h|hr|hrs|hours?)';

/* What was typed for an estimate, in minutes: "15", "15m", "45 min", "1:30",
 * "1h", "1.5h", "1h 30m", "1h30". '' (or 0) is no estimate: 0. NaN when it
 * can't be read, or is longer than a day. */
export function estParse(str) {
  const s = String(str ?? '').trim().toLowerCase();
  if (!s) return 0;
  let m, mins = NaN;
  if ((m = s.match(/^(\d{1,2}):([0-5]?\d)$/))) mins = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = s.match(new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*${UNIT_MIN}?$`)))) mins = Number(m[1]);
  else if ((m = s.match(new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*${UNIT_H}$`)))) mins = Number(m[1]) * 60;
  else if ((m = s.match(new RegExp(`^(\\d+)\\s*${UNIT_H}\\s*(\\d+)\\s*${UNIT_MIN}?$`)))) mins = Number(m[1]) * 60 + Number(m[2]);
  mins = Math.round(mins);
  return Number.isFinite(mins) && mins >= 0 && mins <= EST_MAX ? mins : NaN;
}
/* An estimate as it shows: 45m, 1h, 1h 30m ('' for none). */
export function estLabel(mins) {
  const n = Math.round(Number(mins) || 0);
  if (n <= 0) return '';
  const h = Math.floor(n / 60), m = n % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
export const estOf = t => (Number.isFinite(t.est) && t.est > 0 ? t.est : 0);

/* The Daily lists in Timers: marked with the hourglass and on today (a list not
 * on today's days isn't in Daily today either). Not in Formats, which edits the
 * timers' defaults: list timers have none. */
export function timedLists() {
  if (!taskTimesOn || formatMode) return [];
  return todoLists.filter(l => l.isDefault && l.timed && isListActiveToday(l));
}
/* With timed tasks on and no Daily list in Timers yet, Timers says how to add one. */
export function listTimersHintOn() {
  return taskTimesOn && !formatMode && !todoLists.some(l => l.isDefault && l.timed);
}
/* A list's time left (its unchecked tasks) and all of its time, in seconds. */
export function listTimeLeft(l) { return l.tasks.reduce((s, t) => s + (t.done ? 0 : estOf(t)), 0) * 60; }
export function listTimeTotal(l) { return l.tasks.reduce((s, t) => s + estOf(t), 0) * 60; }
/* Beside a Daily list's title (in Daily, and on Home when it's starred): what its
 * unchecked tasks take, "1h 25m left", or "all done"; nothing for a list with no
 * times. Kept up by paintListTimesLeft as tasks are checked and times typed. */
export function listTimeLeftLabel(l) {
  if (!listTimeTotal(l)) return '';
  const left = listTimeLeft(l) / 60;
  return left ? `${estLabel(left)} left` : 'all done';
}
export function listTimeLeftHtml(l) {
  const label = listTimeLeftLabel(l);
  return `<span class="list-time-left lttl-${l.id}${label === 'all done' ? ' all-done' : ''}" title="What its unchecked tasks take">${label}</span>`;
}
export function paintListTimesLeft() {
  if (!taskTimesOn) return;
  todoLists.forEach(l => {
    if (!l.isDefault) return;
    const label = listTimeLeftLabel(l);
    document.querySelectorAll(`.lttl-${l.id}`).forEach(el => {
      if (el.textContent !== label) el.textContent = label;
      el.classList.toggle('all-done', label === 'all done');
    });
  });
}
/* The list timers' time left together, for Time remaining: a task in two of
 * them under one name is one task, counted once. */
export function timedListsRemaining() {
  const counted = new Set();
  let mins = 0;
  timedLists().forEach(l => l.tasks.forEach(t => {
    if (t.done || !estOf(t)) return;
    const key = normTaskName(t.text) || `#${t.id}`;
    if (counted.has(key)) return;
    counted.add(key);
    mins += estOf(t);
  }));
  return mins * 60;
}

/* ── changes ── */

/* Settings → Timed tasks. */
export function taskTimesSet(on) {
  taskTimesOn = !!on;
  renderTodos();     // the estimates and hourglasses on Daily lists
  renderTimers();    // the list timers, Home's chips, Time remaining
  saveToLocal();
}

/* The hourglass on a Daily list: in Timers or not. */
export function toggleTimedList(id) {
  const l = listById(id);
  if (!l || !l.isDefault) return;
  if (l.timed) delete l.timed; else l.timed = true;
  renderTodos();     // (and the list timers with it)
  saveToLocal();
}

/* A task's estimate, typed in its chip; the same for every Daily task with its name. */
export function setTaskEst(listId, taskId, value) {
  const list = listById(listId);
  const task = list && list.tasks.find(t => t.id === taskId);
  if (!task) return;
  const mins = estParse(value);
  if (Number.isNaN(mins)) {
    showToast('Type how long it takes, like 15, 45m, 1:30 or 1h 30m');
    paintEst(task);   // (back to what it was)
    return;
  }
  syncedTaskTargets(list, task).forEach(({ task: tk }) => {
    if (mins) tk.est = mins; else delete tk.est;
    paintEst(tk);
  });
  updateListTimers();
  saveToLocal();
}
function paintEst(task) {
  const label = estLabel(estOf(task));
  document.querySelectorAll(`input.task-est-${task.id}`).forEach(el => {
    if (el.value !== label) el.value = label;
    el.closest('.task-est')?.classList.toggle('has-est', !!label);
  });
}

/* A task row's estimate: an hourglass and what it takes, typed in place. */
export function taskEstHtml(list, task) {
  const label = estLabel(estOf(task));
  return `<label class="task-est${label ? ' has-est' : ''}" title="How long it takes, like 15, 45m, 1:30 or 1h 30m">${HOURGLASS_SVG}<input class="task-est-input task-est-${task.id}" value="${label}" placeholder="time" size="5" autocomplete="off" spellcheck="false" aria-label="How long ${escAttr(task.text || 'this task')} takes"
    onfocus="this.select()" onchange="setTaskEst(${list.id},${task.id},this.value)"
    onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();}"></label>`;
}
/* A Daily list's hourglass, beside its star. */
export function timedBtnHtml(list) {
  return `<button class="list-timed-btn ${list.timed ? 'timed' : ''}" onclick="toggleTimedList(${list.id})" aria-pressed="${list.timed ? 'true' : 'false'}"
    title="${list.timed ? 'Take this list out of Timers' : 'Add this list to Timers: its tasks’ times count down as you check them off'}">${HOURGLASS_SVG}</button>`;
}

/* A list timer, pressed: the list in Daily (Timers' hint: Daily). */
export function openTimedList(id) {
  if (overlayApp()) overlayTab('daily');
  else if (isMobileLayout()) goTab('daily', true);
  else showDesktopDaily();
  if (id == null) return;
  setTimeout(() => {
    const card = document.querySelector(`#defaultContainer-${isMobileLayout() ? 'm' : 'd'} .todo-card[data-list-id="${id}"]`);
    if (!card) return;
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    card.classList.remove('list-flash');
    void card.offsetWidth;                   // (restart the flash)
    card.classList.add('list-flash');
  }, 380);                                   // after the tab slides in
}
