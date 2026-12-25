/* assistdo.js — What the assistant does. runActions() carries out the actions a
 * message asked for (from quick commands, assistparse.js, or the local AI,
 * assistai.js) through the same state and functions the screens use, so a change
 * saves and syncs like any other, and says what it did. Everything it changes can
 * be undone from its reply; deleting asks first. Questions are answered from the
 * app's own numbers, never from the model. */
import {
  calDateKey, calFmtTime, calKeyToDate, calTimeToMins, calToday, fmt, getRemaining, isMobileLayout,
} from './util.js';
import { CAL_COLORS } from './config.js';
import { saveToLocal } from './persistence.js';
import {
  isListActiveToday, listById, nextTaskId, nextTodoId, removeTask, renderTodos, todoLists, toggleTask,
} from './lists.js';
import {
  dbdById, dbdLabelFor, dbdTasks, dbdTodayKey, nextDbdId, removeDbdTask, renderDbd, toggleDbdTask,
} from './dbd.js';
import {
  resetTimer, timerFinishText, timers, timersRemaining, toggleTimer, toggleWakeup, updateTimerUI, wokenUp,
} from './timers.js';
import {
  estLabel, estOf, listTimeLeft, setTaskEst, taskTimesOn, taskTimesSet, toggleTimedList,
} from './tasktimes.js';
import {
  calDesktopOpen, calDisplayDays, calEnsureDay, calEvents, calRefresh, calSave, calTemplates, calToggleDesktop,
  nextCalEventId,
} from './calendar.js';
import { calBlocksFor } from './syncmerge.js';
import {
  gcalCalendars, gcalDeleteEvent, gcalEvents, gcalIsConnected, gcalPushEvent, gcalSyncAll,
} from './gcal.js';
import {
  budgetAddPurchase, budgetRemovePurchase, budgetToggleDesktop, money, todayBalance, totalBalance,
} from './budget.js';
import { formatMode } from './formats.js';
import { homeToggleDesktop, renderHome } from './home.js';
import { goTab, openDigestTab, showDesktopPage, viewExists } from './views.js';
import { openSettings } from './settings.js';
import { bestMatch, findTime, matchScore, MATCH_MIN, minsToHHMM, parseLength, resolveDay } from './assistparse.js';
import { namesIn } from './assistvocab.js';

/* The names a message can mean: what quickParse and the model's prompt are given. */
export function assistContext(now = new Date()) {
  return {
    now,
    lists: todoLists.filter(l => String(l.title || '').trim()).map(l => ({ title: l.title.trim(), daily: !!l.isDefault })),
    timers: timers.map(t => t.label).filter(Boolean),
  };
}
/* The words this device knows, for the speech model's prompt (assistvocab.js): list
 * and timer names, and the people named in events and tasks. */
export function assistVocab() {
  const ctx = assistContext();
  const texts = [];
  const titles = evs => Object.keys(evs || {}).sort().slice(-180).forEach(k => (evs[k] || []).forEach(e => { if (e && e.title) texts.push(e.title); }));
  titles(calEvents);
  if (gcalIsConnected()) titles(gcalEvents);
  todoLists.forEach(l => (l.tasks || []).forEach(t => { if (t && t.text) texts.push(t.text); }));
  return { lists: ctx.lists.map(l => l.title), timers: ctx.timers, names: namesIn(texts.slice(-2000)) };
}

const q = s => `“${s}”`;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
function capital(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
/* "today", "tomorrow", "Fri, Dec 19" */
function dayWord(key) {
  const w = dbdLabelFor(key);
  return /^(Today|Tomorrow|Yesterday)$/.test(w) ? w.toLowerCase() : w;
}
function timeSpan(start, end) {
  const s = calFmtTime(start), e = end ? calFmtTime(end) : '';
  if (!e) return s;
  const sameHalf = s.slice(-2) === e.slice(-2);
  return `${sameHalf ? s.slice(0, -2) : s}–${e}`;
}
function hhmm(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return `${m[1].padStart(2, '0')}:${m[2]}`;
  const t = findTime(/^\d{1,2}$/.test(s) ? `at ${s}` : s);
  return t ? minsToHHMM(t.start) : null;
}
function durWords(secs) { return estLabel(Math.round(secs / 60)) || 'no time'; }

function result() { return { lines: [], undo: [], choices: [], confirm: null, close: false }; }
function say(out, kind, text) { out.lines.push({ kind, text }); }
function changed() { renderHome(); saveToLocal(); }

/* ───────────────────────── FINDING THINGS ───────────────────────── */
/* Tasks someone could mean: Daily lists on today, the other lists, Day by Day. */
function taskCandidates() {
  const out = [];
  todoLists.forEach(l => {
    if (l.isDefault && !isListActiveToday(l)) return;
    l.tasks.forEach(t => { if (String(t.text || '').trim()) out.push({ kind: 'list', list: l, task: t }); });
  });
  dbdTasks.forEach(t => { if (String(t.text || '').trim()) out.push({ kind: 'dbd', list: null, task: t }); });
  return out;
}
function refOf(c) { return c.kind === 'dbd' ? `dbd:${c.task.id}` : c.kind === 'event' ? `event:${c.key}:${c.ev.id}` : `list:${c.list.id}:${c.task.id}`; }
function byRef(ref) {
  const [kind, a, b] = String(ref || '').split(':');
  if (kind === 'dbd') { const t = dbdById(Number(a)); return t ? { kind, list: null, task: t } : null; }
  if (kind === 'list') {
    const l = listById(Number(a)); const t = l && l.tasks.find(x => x.id === Number(b));
    return t ? { kind, list: l, task: t } : null;
  }
  if (kind === 'event') { const ev = (calEvents[a] || []).find(e => e.id === Number(b)); return ev ? { kind, key: a, ev } : null; }
  return null;
}
function whereOf(c) { return c.kind === 'dbd' ? 'Day by Day' : c.kind === 'event' ? `the calendar, ${dayWord(c.key)}` : c.list.title || 'a list'; }
function nameOf(c) { return c.kind === 'event' ? c.ev.title : c.task.text; }

/* Ranks candidates for what someone typed. wantDone: the state they'd change it
 * from wins a near tie ("done laundry" means the unchecked one). */
function rank(query, cands, wantDone) {
  const today = dbdTodayKey();
  const scored = cands.map(c => {
    let s = matchScore(query, nameOf(c));
    if (s < MATCH_MIN) return null;
    if (wantDone !== undefined && c.task && !!c.task.done !== wantDone) s += 0.04;
    if (c.task && ((c.task.due && c.task.due <= today) || (c.list && c.list.isDefault))) s += 0.02;
    return { c, s };
  }).filter(Boolean).sort((a, b) => b.s - a.s);
  if (!scored.length) return null;
  const top = scored[0];
  const key = x => `${nameOf(x.c).trim().toLowerCase()}`;
  const tied = scored.slice(1).filter(x => x.s >= top.s - 0.04 && key(x) !== key(top)).slice(0, 3).map(x => x.c);
  return { top: top.c, tied };
}
/* "Which one?" buttons: the same action, pinned to each candidate. */
function askWhich(out, label, cands, action) {
  say(out, 'info', label);
  cands.slice(0, 4).forEach(c => out.choices.push({ label: `${nameOf(c)} · ${whereOf(c)}`, actions: [{ ...action, ref: refOf(c) }] }));
}
function listsNamed(query, opts = {}) {
  const lists = todoLists.filter(l => String(l.title || '').trim() && (opts.daily === undefined || !!l.isDefault === opts.daily));
  return bestMatch(query, lists, l => l.title);
}
function listNames(daily) {
  return todoLists.filter(l => String(l.title || '').trim() && !!l.isDefault === daily).map(l => l.title.trim());
}
function inFormats(out) {
  if (!formatMode) return false;
  say(out, 'warn', 'Focus is editing defaults in Formats. Press Done first, then ask me again.');
  return true;
}

/* ───────────────────────── ACTIONS ───────────────────────── */
function addTask(a, out) {
  const texts = (Array.isArray(a.texts) ? a.texts : [a.text]).map(t => clip(t, 200).replace(/^["“']+|["”']+$/g, '')).filter(Boolean);
  if (!texts.length) { say(out, 'info', 'What should I add?'); return; }
  if (inFormats(out)) return;
  const due = a.date ? resolveDay(a.date) : null;
  const toDayByDay = list => ({ do: 'add_task', texts: list, date: due || undefined });
  const names = texts.map(q).join(', ');
  if (a.list) {
    let hit = listsNamed(a.list);
    let made = null;
    if (!hit && a.create) {
      made = { id: nextTodoId(), title: capital(clip(a.list, 60)), color: '#5DCAA5', tasks: [], isDefault: false };
      todoLists.push(made);
      hit = { item: made };
      say(out, 'done', `Made a list called ${made.title}`);
    }
    if (!hit) {
      const others = listNames(false);
      say(out, 'info', `There's no list called ${q(clip(a.list, 60))}.${others.length ? ` Your lists: ${others.join(', ')}.` : ''}`);
      out.choices.push({ label: `Make a ${q(capital(clip(a.list, 60)))} list`, actions: [{ do: 'add_task', texts, list: a.list, date: due || undefined, create: true }] });
      out.choices.push({ label: `Add ${a.full ? q(a.full) : names} to Day by Day`, actions: [toDayByDay(a.full ? [a.full] : texts)] });
      return;
    }
    const l = hit.item;
    if (l.isDefault) {
      say(out, 'info', `${q(l.title)} is a Daily list: its tasks change in Formats, so they stay the same every day.`);
      out.choices.push({ label: `Add ${names} to Day by Day`, actions: [toDayByDay(texts)] });
      return;
    }
    const added = texts.map(text => {
      const task = { id: nextTaskId(), text, done: false };
      if (due) task.due = due;
      l.tasks.push(task);
      say(out, 'done', `Added ${q(text)} to ${l.title}${due ? ` for ${dayWord(due)}` : ''}`);
      return task.id;
    });
    renderTodos();
    if (due) renderDbd();
    changed();
    out.undo.push(() => {
      const L = listById(l.id);
      if (!L) return;
      L.tasks = L.tasks.filter(t => !added.includes(t.id));
      if (made && !L.tasks.length) { const i = todoLists.indexOf(L); if (i >= 0) todoLists.splice(i, 1); }   // the list it made, if nothing else went in it
      renderTodos(); renderDbd(); changed();
    });
    return;
  }
  const key = due || dbdTodayKey();
  const ids = texts.map(text => {
    const t = { id: nextDbdId(), text, due: key, done: false };
    dbdTasks.push(t);
    say(out, 'done', `Added ${q(text)} to Day by Day for ${dayWord(key)}`);
    return t.id;
  });
  renderDbd();
  changed();
  out.undo.push(() => { ids.forEach(id => { if (dbdById(id)) removeDbdTask(id); }); renderHome(); });
}

function setDone(c, done) {
  if (!!c.task.done === done) return false;
  if (c.kind === 'dbd') toggleDbdTask(c.task.id);
  else toggleTask(c.list.id, c.task.id);
  renderHome();
  return true;
}
function checkTask(a, out) {
  if (inFormats(out)) return;
  const done = a.done !== false;
  let c = a.ref ? byRef(a.ref) : null;
  if (!c) {
    const query = clip(a.task, 120);
    if (!query) { say(out, 'info', 'Which task?'); return; }
    let cands = taskCandidates();
    if (a.list) { const lh = listsNamed(a.list); if (lh) cands = cands.filter(x => x.list && x.list.id === lh.item.id); }
    const hit = rank(query, cands, done);
    if (!hit) { say(out, 'info', `I couldn't find a task called ${q(query)}.`); return; }
    if (hit.tied.length) { askWhich(out, `Which ${q(query)}?`, [hit.top, ...hit.tied], { do: 'check_task', done }); return; }
    c = hit.top;
  }
  if (!c.task) return;
  const name = c.task.text;
  if (!setDone(c, done)) { say(out, 'info', `${q(name)} is already ${done ? 'checked off' : 'unchecked'}.`); return; }
  say(out, 'done', `${done ? 'Checked off' : 'Unchecked'} ${q(name)} · ${whereOf(c)}`);
  const ref = refOf(c);
  out.undo.push(() => { const now = byRef(ref); if (now && !!now.task.done === done) setDone(now, !done); });
}

function eventCandidates() {
  const today = dbdTodayKey();
  const out = [];
  Object.keys(calEvents).filter(k => k >= today).forEach(key => {
    (calEvents[key] || []).forEach(ev => { if (ev.type !== 'divider' && String(ev.title || '').trim()) out.push({ kind: 'event', key, ev }); });
  });
  return out;
}
function removeTaskAction(a, out) {
  if (inFormats(out)) return;
  let c = a.ref ? byRef(a.ref) : null;
  if (!c) {
    const query = clip(a.task, 120);
    if (!query) { say(out, 'info', 'Which task?'); return; }
    let cands = [...taskCandidates(), ...eventCandidates()];
    if (a.list) { const lh = listsNamed(a.list); if (lh) cands = cands.filter(x => x.list && x.list.id === lh.item.id); }
    const hit = rank(query, cands);
    if (!hit) { say(out, 'info', `I couldn't find a task or event called ${q(query)}.`); return; }
    if (hit.tied.length) { askWhich(out, `Delete which ${q(query)}?`, [hit.top, ...hit.tied], { do: 'remove_task' }); return; }
    c = hit.top;
  }
  if (c.kind === 'list' && c.list.isDefault) {
    say(out, 'info', `${q(c.task.text)} is in a Daily list: those change in Formats. You can check it off instead.`);
    return;
  }
  if (!a.confirmed) {
    out.confirm = { text: `Delete ${q(nameOf(c))} from ${whereOf(c)}?`, yes: 'Delete', actions: [{ do: 'remove_task', ref: refOf(c), confirmed: true }] };
    return;
  }
  if (c.kind === 'event') { removeEvent(c, out); return; }
  if (c.kind === 'dbd') {
    const copy = { ...c.task };
    const at = dbdTasks.indexOf(c.task);
    removeDbdTask(c.task.id);
    renderHome();
    say(out, 'done', `Deleted ${q(copy.text)} from Day by Day`);
    out.undo.push(() => {
      if (dbdById(copy.id)) return;
      dbdTasks.splice(Math.min(at, dbdTasks.length), 0, copy);
      renderDbd(); changed();
    });
    return;
  }
  const list = c.list, copy = { ...c.task }, at = list.tasks.indexOf(c.task);
  removeTask(list.id, c.task.id);
  renderHome();
  say(out, 'done', `Deleted ${q(copy.text)} from ${list.title}`);
  out.undo.push(() => {
    const L = listById(list.id);
    if (!L || L.tasks.some(t => t.id === copy.id)) return;
    L.tasks.splice(Math.min(at, L.tasks.length), 0, copy);
    renderTodos(); renderDbd(); changed();
  });
}

function setEstimate(a, out) {
  if (inFormats(out)) return;
  const minutes = typeof a.minutes === 'number' ? Math.round(a.minutes) : parseLength(a.minutes);
  if (!(minutes > 0 && minutes <= 24 * 60)) { say(out, 'info', 'How long does it take? Say it like “cardio takes 30 min”.'); return; }
  const daily = [];
  todoLists.forEach(l => { if (l.isDefault) l.tasks.forEach(t => { if (String(t.text || '').trim()) daily.push({ kind: 'list', list: l, task: t }); }); });
  let c = a.ref ? byRef(a.ref) : null;
  if (!c) {
    const query = clip(a.task, 120);
    const hit = rank(query, daily);
    if (!hit) {
      const other = rank(query, taskCandidates());
      say(out, 'info', other ? `Times are for Daily tasks, and ${q(other.top.task.text)} isn't in a Daily list.` : `I couldn't find a Daily task called ${q(query)}.`);
      return;
    }
    if (hit.tied.length) { askWhich(out, `Which ${q(query)}?`, [hit.top, ...hit.tied], { do: 'set_estimate', minutes }); return; }
    c = hit.top;
  }
  const before = estOf(c.task);
  setTaskEst(c.list.id, c.task.id, String(minutes));
  renderHome();
  say(out, 'done', `${q(c.task.text)} takes ${estLabel(minutes)}${taskTimesOn ? '' : ' (turn on Settings → Timed tasks to see times)'}`);
  const ref = refOf(c);
  out.undo.push(() => { const now = byRef(ref); if (now && estOf(now.task) === minutes) { setTaskEst(now.list.id, now.task.id, String(before)); renderHome(); } });
}

function timerAction(a, out) {
  if (inFormats(out)) return;
  const op = ['start', 'pause', 'reset'].includes(a.op) ? a.op : 'start';
  if (String(a.timer || '').toLowerCase() === 'all' || (!a.timer && op === 'pause')) {
    const running = timers.filter(t => t.running);
    if (op !== 'pause') { say(out, 'info', 'Which timer?'); return; }
    if (!running.length) { say(out, 'info', 'No timers are running.'); return; }
    const ids = running.map(t => t.id);
    ids.forEach(id => toggleTimer(id));
    renderHome();
    say(out, 'done', `Paused ${running.map(t => t.label).join(', ')}`);
    out.undo.push(() => { ids.forEach(id => { const t = timers.find(x => x.id === id); if (t && !t.running && t.seconds > 0) toggleTimer(id); }); renderHome(); });
    return;
  }
  const hit = bestMatch(clip(a.timer, 80), timers, t => t.label);
  if (!hit) { say(out, 'info', `There's no timer called ${q(clip(a.timer, 60))}. Your timers: ${timers.map(t => t.label).join(', ')}.`); return; }
  const t = hit.item;
  if (op === 'start') {
    if (t.running) { say(out, 'info', `${t.label} is already running.`); return; }
    if (t.seconds <= 0) { say(out, 'info', `${t.label} is at zero. Say “reset ${t.label}” first.`); return; }
    toggleTimer(t.id);
    say(out, 'done', `Started ${t.label} · ${fmt(getRemaining(t))} left`);
    out.undo.push(() => { if (t.running) toggleTimer(t.id); renderHome(); });
  } else if (op === 'pause') {
    if (!t.running) { say(out, 'info', `${t.label} isn't running.`); return; }
    toggleTimer(t.id);
    say(out, 'done', `Paused ${t.label} · ${fmt(getRemaining(t))} left`);
    out.undo.push(() => { if (!t.running && t.seconds > 0) toggleTimer(t.id); renderHome(); });
  } else {
    const was = { seconds: getRemaining(t), running: t.running };
    resetTimer(t.id);
    say(out, 'done', `Reset ${t.label} to ${fmt(t.seconds)}`);
    out.undo.push(() => {
      t.seconds = Math.round(was.seconds);
      t.running = false; t.startedAt = null; t.secondsAtStart = null;
      if (was.running) { t.startedAt = Date.now(); t.secondsAtStart = t.seconds; t.running = true; }
      updateTimerUI(t.id); saveToLocal(); renderHome();
    });
  }
  renderHome();
}

function timeList(a, out) {
  if (inFormats(out)) return;
  const on = a.on !== false;
  const hit = listsNamed(clip(a.list, 80));
  if (!hit) { say(out, 'info', `There's no list called ${q(clip(a.list, 60))}. Daily lists: ${listNames(true).join(', ') || 'none yet'}.`); return; }
  const l = hit.item;
  if (!l.isDefault) { say(out, 'info', `Only Daily lists go on Timers, and ${q(l.title)} isn't one.`); return; }
  const turnedOn = on && !taskTimesOn;
  if (turnedOn) { taskTimesSet(true); say(out, 'done', 'Turned on Timed tasks'); }
  if (!!l.timed === on) say(out, 'info', `${l.title} is ${on ? 'already' : 'not'} on Timers.`);
  else {
    toggleTimedList(l.id);
    const left = listTimeLeft(l);
    say(out, 'done', on ? `Put ${l.title} on Timers${left ? ` · ${durWords(left)} left` : ' (give its tasks times, like “cardio takes 30 min”)'}` : `Took ${l.title} off Timers`);
  }
  renderHome();
  const id = l.id;
  out.undo.push(() => {
    const L = listById(id);
    if (L && !!L.timed === on) toggleTimedList(id);
    if (turnedOn && taskTimesOn) taskTimesSet(false);
    renderHome();
  });
}

function shownDays() { return new Set(calDisplayDays().map(calDateKey)); }
async function addEvent(a, out) {
  if (inFormats(out)) return;
  const title = capital(clip(a.title || a.text, 120));
  if (!title) { say(out, 'info', 'What should the event be called?'); return; }
  const key = resolveDay(a.date) || dbdTodayKey();
  const start = hhmm(a.start);
  if (!start) {
    say(out, 'info', `What time is ${q(title)} on ${dayWord(key)}? Say it with a time, like “${title.toLowerCase()} ${dayWord(key) === 'today' ? '' : dayWord(key) + ' '}at 3pm”.`);
    out.choices.push({ label: `Add ${q(title)} to Day by Day instead`, actions: [{ do: 'add_task', text: title, date: key }] });
    return;
  }
  let end = hhmm(a.end);
  if (!end || calTimeToMins(end) <= calTimeToMins(start)) end = minsToHHMM(Math.min(1439, calTimeToMins(start) + 60));
  if (!shownDays().has(key) || key < dbdTodayKey()) {
    const text = `${title}, ${timeSpan(start, end)}`;
    if (key < dbdTodayKey()) { say(out, 'info', `${dayWord(key)} is past, so I didn't add ${q(title)}.`); return; }
    say(out, 'info', `The calendar holds the week it shows, and ${dayWord(key)} is further out.`);
    addTask({ text, date: key }, out);
    return;
  }
  calEnsureDay(key);
  const ev = { id: nextCalEventId(), title, start, end, color: CAL_COLORS[0], type: 'event' };
  calEvents[key].push(ev);
  calRefresh(); calSave(); changed();
  say(out, 'done', `Added ${q(title)} to the calendar: ${dayWord(key) === 'today' || dayWord(key) === 'tomorrow' ? capital(dayWord(key)) : dayWord(key)}, ${timeSpan(start, end)}`);
  out.undo.push(() => {
    const list = calEvents[key] || [];
    if (!list.some(e => e.id === ev.id)) return;
    calEvents[key] = list.filter(e => e.id !== ev.id);
    calRefresh(); calSave(); changed();
    if (ev.gcalId && gcalIsConnected()) gcalDeleteEvent(ev.gcalId, ev.gcalCalId).then(() => gcalSyncAll());
  });
  if (gcalIsConnected()) {                         // as the event editor does: sent to the first calendar shown
    const calId = gcalCalendars.find(c => c.enabled)?.id;
    if (calId) {
      const gcalId = await gcalPushEvent(ev, key, calId);
      if (gcalId && (calEvents[key] || []).includes(ev)) { ev.gcalId = gcalId; ev.gcalCalId = calId; calSave(); say(out, 'done', 'Sent it to Google Calendar too'); }
      gcalSyncAll();
    }
  }
}
function removeEvent(c, out) {
  const { key, ev } = c;
  const at = (calEvents[key] || []).indexOf(ev);
  calEvents[key] = (calEvents[key] || []).filter(e => e !== ev);
  calRefresh(); calSave(); renderTodos(); renderDbd(); changed();
  say(out, 'done', `Deleted ${q(ev.title)} from the calendar`);
  const fromGoogle = !!(ev.gcalId && ev.gcalCalId && gcalIsConnected());
  if (fromGoogle) gcalDeleteEvent(ev.gcalId, ev.gcalCalId).then(() => gcalSyncAll());
  out.undo.push(() => {
    calEnsureDay(key);
    if (calEvents[key].some(e => e.id === ev.id)) return;
    const back = { ...ev };
    if (fromGoogle) { delete back.gcalId; delete back.gcalCalId; }
    calEvents[key].splice(Math.max(0, Math.min(at, calEvents[key].length)), 0, back);
    calRefresh(); calSave(); changed();
    if (fromGoogle) {
      gcalPushEvent(back, key, ev.gcalCalId).then(id => { if (id) { back.gcalId = id; back.gcalCalId = ev.gcalCalId; calSave(); } gcalSyncAll(); });
    }
  });
}

function spend(a, out) {
  const amount = Math.round(Number(String(a.amount ?? '').replace(/[$,\s]/g, '')) * 100) / 100;
  if (!(amount > 0 && amount < 1e6)) { say(out, 'info', 'How much? Say it like “spent $12 on lunch”.'); return; }
  const title = capital(clip(a.title, 60)) || 'Purchase';
  const p = budgetAddPurchase(title, amount);
  const left = todayBalance();
  say(out, 'done', `Logged ${money(amount)} for ${title} · ${left >= 0 ? `${money(left)} left today` : `${money(-left)} over today's budget`}`);
  out.undo.push(() => { budgetRemovePurchase(p.id); });
}

const VIEW_LABELS = { home: 'Home', timers: 'Timers', lists: 'Lists', daily: 'Daily', calendar: 'Calendar', budget: 'Budget', digest: 'Digest', settings: 'Settings' };
function openView(a, out) {
  const view = String(a.view || '').toLowerCase();
  if (!VIEW_LABELS[view]) { say(out, 'info', `I can open ${Object.values(VIEW_LABELS).join(', ')}.`); return; }
  if (view === 'settings') { openSettings(); say(out, 'done', 'Opened Settings'); out.close = true; return; }
  if (!viewExists(view)) { say(out, 'info', `${VIEW_LABELS[view]} is turned off (Settings → Email Digest).`); return; }
  if (isMobileLayout()) { goTab(view, true); out.close = true; }
  else if (view === 'home') homeToggleDesktop(true);
  else if (view === 'lists' || view === 'daily') showDesktopPage(view);
  else if (view === 'calendar') { if (!calDesktopOpen) calToggleDesktop(); }
  else if (view === 'budget') budgetToggleDesktop(true);
  else if (view === 'digest') openDigestTab();
  else if (view === 'timers') { say(out, 'info', 'Timers are in the sidebar on the left.'); return; }
  say(out, 'done', `Opened ${VIEW_LABELS[view]}`);
}

function wokeUp(a, out) {
  if (wokenUp) { say(out, 'info', 'Woke up is already checked: the day\'s clock is running.'); return; }
  toggleWakeup();
  renderHome();
  say(out, 'done', 'Checked Woke up: the day\'s clock is running');
  out.undo.push(() => { if (wokenUp) { toggleWakeup(); renderHome(); } });
}

/* ───────────────────────── QUESTIONS ───────────────────────── */
function datedOpen(key, today) {
  const rows = [];
  dbdTasks.forEach(t => rows.push({ t, where: 'Day by Day' }));
  todoLists.forEach(l => { if (!l.isDefault) l.tasks.forEach(t => { if (t.due) rows.push({ t, where: l.title || 'a list' }); }); });
  return rows.filter(r => !r.t.done && String(r.t.text || '').trim() && (key === today ? r.t.due <= key : r.t.due === key));
}
function tasksAnswer(date) {
  const today = dbdTodayKey();
  const key = resolveDay(date) || today;
  const isToday = key === today;
  const parts = [];
  let count = 0;
  if (isToday) {
    todoLists.filter(l => l.isDefault && isListActiveToday(l)).forEach(l => {
      const left = l.tasks.filter(t => !t.done && String(t.text || '').trim());
      if (left.length) { count += left.length; parts.push(`${l.title}: ${left.map(t => t.text).join(', ')}`); }
    });
  }
  const groups = {};
  datedOpen(key, today).forEach(r => { (groups[r.where] = groups[r.where] || []).push(r.t.text + (r.t.due < today ? ' (overdue)' : '')); count++; });
  Object.entries(groups).forEach(([where, names]) => parts.push(`${where}: ${names.join(', ')}`));
  if (!isToday) {
    const dow = calKeyToDate(key).getDay();
    const routines = todoLists.filter(l => l.isDefault && String(l.title || '').trim() && (!l.activeDays || l.activeDays.includes(dow))).map(l => l.title);
    if (routines.length) parts.push(`Daily lists: ${routines.join(', ')}`);
  }
  if (!count) return isToday ? 'Nothing left for today.' : `Nothing due ${dayWord(key)}.${parts.length ? `\n${parts.join('\n')}` : ''}`;
  return `${count} left ${isToday ? 'today' : `for ${dayWord(key)}`}:\n${parts.join('\n')}`;
}
function timeAnswer() {
  const secs = timersRemaining();
  if (!secs) return 'No time left on your timers.';
  const base = `${durWords(secs)} left on your timers.`;
  return wokenUp
    ? `${base} Back to back from now, you'd finish around ${timerFinishText(secs)}.`
    : `${base} Check Woke up (or tell me “I'm up”) to start the day's clock.`;
}
function budgetAnswer() {
  const b = todayBalance();
  return `${b >= 0 ? `You can spend ${money(b)} more today.` : `You're ${money(-b)} over today's budget.`} Total balance: ${money(totalBalance())}.`;
}
function eventsOn(key) {
  const local = (calEvents[key] || calBlocksFor(calTemplates, key) || []).filter(e => e.type !== 'divider' && e.start);
  const goog = gcalIsConnected() ? (gcalEvents[key] || []) : [];
  const timed = [...local, ...goog.filter(e => !e.allDay && e.start)].sort((a, b) => calTimeToMins(a.start) - calTimeToMins(b.start));
  return { timed, allDay: goog.filter(e => e.allDay) };
}
function calendarAnswer(date) {
  const today = dbdTodayKey();
  const key = resolveDay(date) || today;
  const { timed, allDay } = eventsOn(key);
  const when = dayWord(key);
  const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
  const list = key === today && !date ? timed.filter(e => calTimeToMins(e.end || e.start) > nowMins) : timed;
  if (!list.length && !allDay.length) return `Nothing on the calendar ${key === today && !date ? 'for the rest of today' : when}.`;
  const rows = [...allDay.map(e => `All day: ${e.title || '(untitled)'}`), ...list.map(e => `${timeSpan(e.start, e.end)} ${e.title || '(untitled)'}`)];
  return `${capital(when)}:\n${rows.join('\n')}`;
}
function timersAnswer() {
  const running = timers.filter(t => t.running);
  return running.length ? `Running: ${running.map(t => `${t.label} (${fmt(getRemaining(t))} left)`).join(', ')}` : 'No timers are running.';
}
export const HELP_TEXT = [
  'Tell me what to do, in a few words:',
  '“add milk and eggs to groceries”, “remind me to call mom tomorrow”',
  '“done laundry”, “uncheck cardio”, “delete milk from groceries”',
  '“dentist tuesday 3 to 4”, “standup tomorrow at 9:30”',
  '“spent $12 on lunch”, “how much can I spend today?”',
  '“start productivity”, “pause all timers”, “cardio takes 30 min”',
  '“what\'s left today?”, “what\'s on my calendar tomorrow?”, “open budget”',
  'Each reply has Undo. With Local AI on (Settings → Assistant), I understand longer messages too.',
].join('\n');

function ask(a, out) {
  const about = String(a.about || '').toLowerCase();
  const text = about === 'budget' ? budgetAnswer()
    : about === 'time' ? timeAnswer()
    : about === 'calendar' ? calendarAnswer(a.date)
    : about === 'timers' ? timersAnswer()
    : about === 'day' ? `${calendarAnswer(a.date)}\n\n${tasksAnswer(a.date)}`   // "what do I have on friday?": both
    : tasksAnswer(a.date);
  say(out, 'answer', text);
}

/* ───────────────────────── RUN ───────────────────────── */
const HANDLERS = {
  add_task: addTask, check_task: checkTask, remove_task: removeTaskAction, set_estimate: setEstimate,
  timer: timerAction, time_list: timeList, add_event: addEvent, spend, open: openView, woke_up: wokeUp, ask,
  help: (a, out) => say(out, 'answer', HELP_TEXT),
  reply: (a, out) => { const t = clip(a.text, 400); if (t) say(out, 'answer', t); },
};
export const ACTION_NAMES = Object.keys(HANDLERS);

/* Runs actions in order. Returns { lines: [{ kind: done|info|warn|answer, text }],
 * undo: [fn], choices: [{ label, actions }], confirm: { text, yes, actions } | null,
 * close: the phone's sheet should close (a tab was opened). */
export async function runActions(actions) {
  const out = result();
  /* "milk and eggs" to the same list on the same day: one action, so a list that
   * isn't there is said once, with one set of buttons */
  const merged = [];
  (actions || []).slice(0, 12).forEach(a => {
    const prev = merged[merged.length - 1];
    if (a && prev && a.do === 'add_task' && prev.do === 'add_task' && a.list && a.list === prev.list && a.date === prev.date && !a.full && !prev.full) {
      prev.texts = [...(prev.texts || [prev.text]), ...(a.texts || [a.text])];
    } else merged.push(a && a.do === 'add_task' ? { ...a } : a);
  });
  for (const a of merged) {
    const fn = a && HANDLERS[a.do];
    if (!fn) continue;
    try { await fn(a, out); }
    catch (e) { say(out, 'warn', `Something went wrong: ${e && e.message ? e.message : e}`); }
  }
  return out;
}
