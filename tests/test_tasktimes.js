/* Timed tasks (js/tasktimes.js): with Settings → Timed tasks on, a Daily task says
 * how long it takes, and a Daily list with the purple hourglass joins Timers as a
 * list timer whose time is what its unchecked tasks take, so checking one off
 * takes its time off; Time remaining and est. finish count it with the timers.
 * Also: saved, reloaded, exported, synced to another device, and kept when a
 * device still on the version before (build 13) drops them from its copy.
 * Run: npm test -- tasktimes (or node --experimental-vm-modules tests/test_tasktimes.js) */
const path = require('path');
const { pathToFileURL } = require('url');
const { loadApp, ROOT } = require('./load-app');
const { createFakeFirebase } = require('./fake-firebase');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (got ${JSON.stringify(a)})`); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(20); }
  return fn();
}
const BOOT = { 'focus-tour-done': '1' };
const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);

/* Two Daily lists of our own, on every day: Morning (Stretch, Gym, Shower) and
 * Evening (Gym, Read): Gym is in both, so it is one task (same name). */
function seedLists(w) {
  return w.eval(`(() => {
    const mk = (title, color, names) => ({ id: nextTodoId(), title, color, isDefault: true, activeDays: null, tasks: makeTasks(names) });
    const m = mk('Morning', '#22C55E', ['Stretch', 'Gym', 'Shower']);
    const e = mk('Evening', '#8B5CF6', ['Gym', 'Read']);
    todoLists = [...todoLists.filter(l => !l.isDefault), m, e];
    renderTodos(); saveToLocal();
    return { m: m.id, e: e.id, stretch: m.tasks[0].id, gym: m.tasks[1].id, shower: m.tasks[2].id, gym2: e.tasks[0].id, read: e.tasks[1].id };
  })()`);
}
/* type a time into a task's chip, as a person would: then Enter (a change event) */
function typeEst(w, taskId, value) {
  const inp = w.document.querySelector(`#defaultContainer-d input.task-est-${taskId}`);
  inp.focus(); inp.value = value;
  inp.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const card = (d, listId, pfx = 'd') => d.querySelector(`#timerStack-${pfx} .ltcard-${listId}`);

(async () => {
  console.log('\n── 1. Off until Settings → Timed tasks turns it on ──');
  const { w, d, errors } = await loadApp({ storage: BOOT, before: x => { x.HTMLElement.prototype.scrollIntoView = function () {}; } });
  const ids = seedLists(w);
  eq(w.eval('taskTimesOn'), false, 'off on a new device');
  eq(d.querySelectorAll('.task-est').length + d.querySelectorAll('.list-timed-btn').length, 0, 'so Daily shows no times and no hourglasses');
  eq(d.querySelectorAll('.list-timer-card').length, 0, 'and Timers no list timers');
  w.openSettings('timed');
  ok(d.querySelector('[data-settings-section="timed"].active'), 'Settings has a Timed tasks section');
  const sw = d.getElementById('taskTimesToggle');
  ok(sw && !sw.checked, 'with its switch off');
  sw.click();
  eq(w.eval('taskTimesOn'), true, 'the switch turns it on');
  w.closeModal('settingsModal');
  const morning = () => d.querySelector(`#defaultContainer-d .todo-card[data-list-id="${ids.m}"]`);
  eq(morning().querySelectorAll('.task-est').length, 3, 'each Daily task now has a time chip (an hourglass)');
  ok(morning().querySelector('.list-timed-btn') && morning().querySelector('.list-timed-btn').previousElementSibling.classList.contains('list-star-btn'),
    'and each Daily list an hourglass, beside the star');
  eq(d.querySelectorAll('#todoContainer-d .task-est, #todoContainer-d .list-timed-btn').length, 0, 'not on Lists (the other lists)');
  ok(d.querySelector('#timerStack-d .list-timer-hint') && d.querySelector('#timerStack-m .list-timer-hint'), 'Timers says how to add a Daily list there');
  ok(d.querySelector('#timerStack-d .list-timer-hint').previousElementSibling.classList.contains('timer-card'), 'under the timers');
  ok(JSON.parse(w.localStorage.getItem('focus-app-state')).taskTimes === true, 'the switch is saved (and synced with the state)');

  console.log('\n── 2. A Daily task\'s time, typed in its chip ──');
  const parse = s => w.eval(`estParse(${JSON.stringify(s)})`);
  eq([parse('15'), parse('15m'), parse('45 min'), parse('1:30'), parse('1h'), parse('1.5h'), parse('1h 30m'), parse('1h30'), parse('2 hours'), parse(''), parse('0')].join(','),
    '15,15,45,90,60,90,90,90,120,0,0', 'reads 15, 15m, 45 min, 1:30, 1h, 1.5h, 1h 30m, 1h30, 2 hours; nothing or 0 is no time');
  ok([parse('soon'), parse('-5'), parse('25h'), parse('1:75')].every(Number.isNaN), 'and not words, negatives, more than a day, or 1:75');
  eq([0, 5, 60, 90, 125].map(m => w.eval(`estLabel(${m})`)).join('|'), '|5m|1h|1h 30m|2h 5m', 'shows 5m, 1h, 1h 30m, 2h 5m');
  typeEst(w, ids.stretch, '10');
  typeEst(w, ids.gym, '1:00');
  typeEst(w, ids.shower, '15 min');
  typeEst(w, ids.read, '30');
  const est = id => w.eval(`todoLists.flatMap(l => l.tasks).find(t => t.id === ${id}).est`);
  eq([est(ids.stretch), est(ids.gym), est(ids.shower), est(ids.read)].join(','), '10,60,15,30', 'the times are kept, in minutes');
  eq(d.querySelector(`#defaultContainer-d input.task-est-${ids.gym}`).value, '1h', 'the chip shows it back the short way (1:00 → 1h)');
  ok(d.querySelector(`#defaultContainer-d input.task-est-${ids.gym}`).closest('.task-est').classList.contains('has-est'), 'in purple, as a task with a time');
  eq(est(ids.gym2), 60, 'Gym in Evening has the same time: Daily tasks with one name are one task');
  ok(d.querySelector(`#defaultContainer-d input.task-est-${ids.gym2}`).value === '1h', 'and its chip says so');
  typeEst(w, ids.read, 'later');
  eq(est(ids.read), 30, 'what can\'t be read leaves the time as it was');
  eq(d.querySelector(`#defaultContainer-d input.task-est-${ids.read}`).value, '30m', 'and puts it back in the chip');
  ok(/like 15, 45m, 1:30/.test(text(d.getElementById('toast'))), 'saying how to type one');
  typeEst(w, ids.read, '');
  eq(est(ids.read), undefined, 'emptying the chip takes the time off');
  typeEst(w, ids.read, '30');
  ok(JSON.parse(w.localStorage.getItem('focus-app-state')).todoLists.find(l => l.id === ids.m).tasks.find(t => t.id === ids.gym).est === 60, 'times are saved');
  const pill = (listId, where = '#defaultContainer-d') => d.querySelector(`${where} .lttl-${listId}`);
  eq(text(pill(ids.m)), '1h 25m left', 'beside Morning\'s name: the time its unchecked tasks take');
  eq(text(pill(ids.e)), '1h 30m left', 'and beside Evening\'s');
  ok(pill(ids.m).previousElementSibling.classList.contains('todo-title-input'), 'right after the name');

  console.log('\n── 3. The hourglass puts a list in Timers ──');
  eq(d.querySelectorAll('.list-timer-card').length, 0, 'no list timers before');
  w.toggleTimedList(ids.m);
  eq(d.querySelectorAll('.list-timer-hint').length, 0, 'with a list in Timers, the hint goes');
  ok(morning().querySelector('.list-timed-btn.timed'), 'Morning\'s hourglass is purple (pressed)');
  eq(morning().querySelector('.list-timed-btn').getAttribute('aria-pressed'), 'true', 'and says so to a screen reader');
  ok(card(d, ids.m) && card(d, ids.m, 'm'), 'Morning is in Timers, on a computer and on a phone');
  ok(card(d, ids.m).previousElementSibling && card(d, ids.m).previousElementSibling.classList.contains('tcard-' + w.eval('timers[timers.length - 1].id')), 'after the timers');
  eq(text(card(d, ids.m).querySelector('.list-timer-title')), 'Morning', 'by its name');
  eq(text(card(d, ids.m).querySelector('.timer-display')), '1:25:00', 'its time: 10m + 1h + 15m');
  eq(text(card(d, ids.m).querySelector('.list-timer-count')), '3 of 3 left', '3 of 3 tasks left');
  const rows = (listId, pfx = 'd') => [...card(d, listId, pfx).querySelectorAll('.lt-task')].map(r => text(r.querySelector('.lt-task-text')) + ' ' + text(r.querySelector('.lt-task-est')));
  eq(rows(ids.m).join(' | '), 'Stretch 10m | Gym 1h | Shower 15m', 'its tasks under it, each with its time');
  eq(rows(ids.m, 'm').length, 3, 'on a phone too');
  eq(card(d, ids.m).querySelectorAll('.lt-task .task-check[role="checkbox"]').length, 3, 'each with a checkbox');
  ok(card(d, ids.m).querySelector('.timer-sub').hidden, 'nothing to say under them');
  w.setTaskText(ids.m, ids.stretch, 'Stretch well');
  eq(rows(ids.m)[0], 'Stretch well 10m', 'a task renamed in Daily is renamed here at once');
  w.setTaskText(ids.m, ids.stretch, 'Stretch');
  eq(card(d, ids.m).style.getPropertyValue('--tc'), '#22C55E', 'in the list\'s color');
  eq(parseFloat(card(d, ids.m).querySelector('.timer-progress-fill').style.width), 100, 'all of it left');
  ok(!card(d, ids.m).querySelector('.play-btn, .timer-drag-handle, input'), 'no play button, grip or field: it runs as its tasks are checked');
  ok(card(d, ids.m).querySelector('button.list-timer-title'), 'its name is a button (it opens the list in Daily)');
  eq(text(d.querySelector(`#homeContainer-d .hlchip-${ids.m} .home-timer-time`)), '1:25:00', 'Home\'s Timers show it too');
  ok(JSON.parse(w.localStorage.getItem('focus-app-state')).todoLists.find(l => l.id === ids.m).timed === true, 'the hourglass is saved');

  console.log('\n── 4. Checking a task off takes its time off ──');
  w.eval('wokenUp = true; syncWakeupUI(); updateTimerSummary();');
  const timersOnly = () => w.eval('timers.reduce((s, t) => s + Math.round(getRemaining(t)), 0)');
  const remaining = () => w.eval('timersRemaining()');
  eq(remaining() - timersOnly(), 85 * 60, 'Time remaining counts the list timer with the timers');
  ok(text(d.getElementById('timerSummary-d')).includes(w.eval('fmt(timersRemaining())')), 'and shows it');
  const gymCheck = (pfx = 'd') => card(d, ids.m, pfx).querySelector(`.lt-task .task-checks-${ids.gym}`);
  gymCheck().click();                                   // checked off right there, in Timers
  ok(w.eval(`todoLists.find(l => l.id === ${ids.m}).tasks.find(t => t.id === ${ids.gym}).done`), 'Gym checked off from its list timer');
  eq(text(card(d, ids.m).querySelector('.timer-display')), '25:00', 'Gym checked: 1 h off Morning');
  ok(gymCheck().classList.contains('done') && gymCheck().getAttribute('aria-checked') === 'true', 'its box checked');
  ok(gymCheck('m').classList.contains('done'), 'on the phone\'s Timers too');
  ok(morning().querySelector(`.task-checks-${ids.gym}`).classList.contains('done'), 'and in Daily');
  ok(card(d, ids.m).querySelector(`.lt-task .task-text-${ids.gym}`).classList.contains('done'), 'struck through');
  eq(text(pill(ids.m)), '25m left', 'beside Morning\'s name in Daily: 25m left');
  eq(text(card(d, ids.m).querySelector('.list-timer-count')), '2 of 3 left', '2 of 3 left');
  eq(parseFloat(card(d, ids.m).querySelector('.timer-progress-fill').style.width), 29.4, 'the bar shows what\'s left (25 of 85 minutes)');
  eq(text(d.querySelector(`#homeContainer-d .hlchip-${ids.m} .home-timer-time`)), '25:00', 'on Home too');
  eq(remaining() - timersOnly(), 25 * 60, 'and off Time remaining');
  ok(text(d.getElementById('timerSummary-d')).includes(w.eval('fmt(timersRemaining())')), 'which shows it at once');
  gymCheck().click();
  eq(text(card(d, ids.m).querySelector('.timer-display')), '1:25:00', 'unchecked there: the hour comes back');
  ok(!morning().querySelector(`.task-checks-${ids.gym}`).classList.contains('done') && gymCheck().getAttribute('aria-checked') === 'false', 'unchecked in Daily too');
  w.toggleTask(ids.m, ids.shower);                      // checked in Daily: the list timer's box follows
  ok(card(d, ids.m).querySelector(`.lt-task .task-checks-${ids.shower}`).classList.contains('done'), 'a task checked in Daily is checked in its list timer');
  w.toggleTask(ids.m, ids.shower);

  console.log('\n── 5. Two lists in Timers, and a task in both ──');
  w.toggleTimedList(ids.e);
  ok(card(d, ids.e), 'Evening joins Timers');
  eq(text(card(d, ids.e).querySelector('.timer-display')), '1:30:00', 'Evening: Gym 1h + Read 30m');
  eq(remaining() - timersOnly(), (85 + 30) * 60, 'Time remaining counts Gym once: it\'s one task in two lists');
  w.toggleTask(ids.e, ids.gym2);
  ok(w.eval(`todoLists.find(l => l.id === ${ids.m}).tasks[1].done`), 'checking Gym in Evening checks it in Morning (one task)');
  eq(text(card(d, ids.m).querySelector('.timer-display')) + ' / ' + text(card(d, ids.e).querySelector('.timer-display')), '25:00 / 30:00', 'both lists lose its hour');
  eq(remaining() - timersOnly(), (25 + 30) * 60, 'and Time remaining loses it once');
  w.toggleTask(ids.e, ids.gym2);
  w.toggleTask(ids.m, ids.stretch); w.toggleTask(ids.m, ids.gym); w.toggleTask(ids.m, ids.shower);
  eq(text(card(d, ids.m).querySelector('.timer-display')), '00:00', 'all of Morning done: 00:00');
  eq(card(d, ids.m).querySelectorAll('.lt-task .task-check.done').length, 3, 'every box checked');
  eq(text(pill(ids.m)), 'all done', 'and beside its name: all done');
  ok(pill(ids.m).classList.contains('all-done'), 'in gray');
  w.toggleStarList(ids.m);
  eq(text(pill(ids.m, '#homeContainer-d .home-list-card')), 'all done', 'starred, Morning on Home says so beside its name too');
  w.toggleTask(ids.m, ids.shower);
  eq(text(pill(ids.m, '#homeContainer-d .home-list-card')), '15m left', 'and keeps up there as tasks are checked');
  w.toggleTask(ids.m, ids.shower);
  w.toggleStarList(ids.m);

  console.log('\n── 6. Days, Formats, Reset the day, and the switch off ──');
  w.eval(`todoLists.find(l => l.id === ${ids.e}).activeDays = [(new Date().getDay() + 1) % 7]; renderTodos();`);
  ok(!card(d, ids.e), 'a list not on today\'s days isn\'t in Timers today (nor in Daily)');
  eq(remaining() - timersOnly(), 0, 'nor in Time remaining (Morning is all done)');
  w.eval(`todoLists.find(l => l.id === ${ids.e}).activeDays = null; renderTodos();`);
  ok(card(d, ids.e), 'back on every day, back in Timers');
  w.toggleFormatMode();
  eq(d.querySelectorAll('.list-timer-card').length, 0, 'Formats edits the timers\' defaults: no list timers there');
  ok(d.querySelector(`#defaultContainer-d .todo-card[data-list-id="${ids.e}"] .list-timed-btn.timed`), 'the hourglass still shows on the list');
  w.toggleFormatMode();
  eq(d.querySelectorAll('#timerStack-d .list-timer-card').length, 2, 'Done: they\'re back');
  w.resetAll();
  eq(text(card(d, ids.m).querySelector('.timer-display')), '1:25:00', 'Reset the day: Morning\'s tasks unchecked, all its time back');
  w.eval('wokenUp = true; syncWakeupUI(); updateTimerSummary();');
  w.taskTimesSet(false);
  eq(d.querySelectorAll('.list-timer-card, .task-est, .list-timed-btn, .list-timer-hint').length, 0, 'the switch off: no list timers, times, hourglasses or hint');
  eq(remaining(), timersOnly(), 'Time remaining is the timers\' alone');
  eq(est(ids.gym), 60, 'but the times are kept');
  w.taskTimesSet(true);
  eq(d.querySelectorAll('#timerStack-d .list-timer-card').length, 2, 'on again: both lists are back in Timers, as they were');

  console.log('\n── 7. Opening a list timer opens its list ──');
  w.eval('isMobileLayout = () => false');
  w.homeToggleDesktop(true);
  card(d, ids.e).querySelector(`.lt-task .task-checks-${ids.read}`).click();
  ok(w.eval('homeDesktopOpen'), 'checking a task in a list timer stays where it is');
  w.toggleTask(ids.e, ids.read);
  card(d, ids.e).querySelector('.list-timer-title').click();
  ok(await until(() => d.getElementById('rightPanel').dataset.page === 'daily' && !w.eval('homeDesktopOpen')), 'pressing Evening\'s name in its list timer shows Daily');
  ok(await until(() => d.querySelector(`#defaultContainer-d .todo-card[data-list-id="${ids.e}"]`).classList.contains('list-flash'), 1500), 'and Evening there, flashing purple');
  eq(errors.length, 0, 'no uncaught errors');

  console.log('\n── 8. Saved, reloaded, exported and imported ──');
  {
    const saved = w.localStorage.getItem('focus-app-state');
    const b = await loadApp({ storage: { ...BOOT, 'focus-app-state': saved } });
    eq(b.w.eval('taskTimesOn'), true, 'reopened: the switch is still on');
    ok(b.d.querySelector(`#timerStack-d .ltcard-${ids.m}`) && b.d.querySelector(`#timerStack-d .ltcard-${ids.e}`), 'both lists still in Timers');
    eq(b.d.querySelector(`#defaultContainer-d input.task-est-${ids.shower}`).value, '15m', 'the times still on the tasks');
    const packed = b.w.eval('compressState(gatherState())');
    const lm = packed.tl.find(l => l.i === ids.m);
    ok(packed.tt === 1 && lm.hg === 1 && lm.tk.find(t => t.i === ids.gym).es === 60, 'Export keeps them (tt, hg, es)');
    const c = await loadApp({ storage: BOOT });
    c.w.applyState(packed);
    ok(c.w.eval('taskTimesOn') && c.d.querySelector(`#timerStack-d .ltcard-${ids.m}`), 'and Import brings them back');
    eq(c.w.eval(`todoLists.find(l => l.id === ${ids.e}).tasks.find(t => t.id === ${ids.read}).est`), 30, 'times and all');
    const old = JSON.parse(saved);
    old.build = 13; delete old.taskTimes;
    old.todoLists.forEach(l => { delete l.timed; l.tasks.forEach(t => delete t.est); });
    const e = await loadApp({ storage: { ...BOOT, 'focus-app-state': JSON.stringify(old) } });
    ok(!e.w.eval('taskTimesOn') && !e.d.querySelector('.list-timer-card, .task-est'), 'a copy from before timed tasks loads as before, with them off');
    eq(e.errors.length, 0, 'without errors');
  }

  console.log('\n── 9. Merging copies: a time here, a check there; a device on build 13 ──');
  {
    const sm = await import(pathToFileURL(path.join(ROOT, 'js/syncmerge.js')).href);
    const st = (lists, extra = {}) => ({ version: 1, build: 14, todoLists: lists, ...extra });
    const L = (tasks, more = {}) => ({ id: 1, title: 'Morning', color: '#22C55E', isDefault: true, starred: false, activeDays: null, tasks, ...more });
    const base = st([L([{ id: 5, text: 'Gym', done: false }, { id: 6, text: 'Read', done: false }])]);
    const local = st([L([{ id: 5, text: 'Gym', done: false, est: 60 }, { id: 6, text: 'Read', done: false }], { timed: true })], { taskTimes: true });
    const remote = st([L([{ id: 5, text: 'Gym', done: true }, { id: 6, text: 'Read', done: false }])]);
    const merged = sm.syncMerge(base, local, remote);
    const gym = merged.todoLists[0].tasks[0];
    ok(gym.est === 60 && gym.done === true && merged.todoLists[0].timed === true && merged.taskTimes === true,
      'a time and the hourglass set on one device, the task checked on the other: all kept');
    const off = sm.syncMerge(local, st(local.todoLists), local);
    ok(!('taskTimes' in off), 'the switch turned off on one device is off after a merge');

    const older = { ...remote, build: 13 };   // build 13 dropped est and timed when it took them in
    const back = sm.withTaskTimes(older, local);
    ok(back.todoLists[0].timed === true && back.todoLists[0].tasks[0].est === 60 && back.todoLists[0].tasks[0].done === true,
      'withTaskTimes: what build 13 dropped comes back from the other copy; what it changed (the check) stays');
    eq(sm.withTaskTimes(remote, st([L([{ id: 5, text: 'Gym', done: false }])])), remote, 'nothing to bring back: the same copy');
    const taken = st([L([{ id: 5, text: 'Gym', done: false, est: 20 }])]);
    eq(sm.withTaskTimes(taken, local).todoLists[0].tasks[0].est, 20, 'a time the copy has is its own');
    ok(sm.TASK_TIMES_BUILD === 14 && w.eval('STATE_BUILD') >= 14, 'build 14 is the first to carry them');
  }

  console.log('\n── 10. Two devices: times reach the other; a build-13 device can\'t erase them ──');
  {
    const { cloud, install } = createFakeFirebase();
    /* Focus as it was in build 13: the same app, but its lists and tasks keep no
     * hourglass and no time (it never knew them), and it says build 13 */
    const build13 = (src, file) => {
      const cut = (s, from, to) => { if (!s.includes(from)) throw new Error(`${file} changed: update the build-13 stand-in (${from.trim().slice(0, 40)})`); return s.replace(from, to); };
      if (file === 'js/persistence.js') {
        src = cut(src, 'export const STATE_BUILD = 14;', 'export const STATE_BUILD = 13;');
        src = cut(src, '      ...(l.timed ? { timed: true } : {}),\n', '');
        src = cut(src, '    ...(l.timed && l.isDefault ? { timed: true } : {}),\n', '');
      }
      if (file === 'js/util.js') src = cut(src, '  if (est > 0) o.est = est;\n', '');
      return src;
    };
    const boot = async (storage = {}, transform) => {
      let dev = null;
      const a = await loadApp({ storage: { ...BOOT, ...storage }, transform, before: x => { x.HTMLElement.prototype.scrollIntoView = function () {}; dev = install(x); } });
      a.w.document.querySelectorAll('.modal-overlay.show').forEach(m => m.classList.remove('show'));
      a.signIn = () => dev.signIn();
      a.signOut = () => dev.signOut();
      return a;
    };
    const A = await boot({ 'focus-sync-meta': JSON.stringify({ pushedAt: 1, knownHash: 'x' }) });
    const aIds = seedLists(A.w);
    A.signIn(); await sleep(80);
    const B = await boot({ 'focus-app-state': cloud.val.state, 'focus-sync-meta': JSON.stringify({ pushedAt: 1, knownHash: A.w.eval('syncHash(syncFingerprint(gatherState()))') }) });
    B.signIn(); await sleep(150);
    A.w.taskTimesSet(true);
    A.w.setTaskEst(aIds.m, aIds.gym, '45');
    A.w.toggleTimedList(aIds.m);
    ok(await until(() => B.w.eval('taskTimesOn') && B.d.querySelector(`#timerStack-d .ltcard-${aIds.m}`), 6000), 'B gets the switch and Morning in Timers');
    eq(B.d.querySelector(`#defaultContainer-d input.task-est-${aIds.gym}`)?.value, '45m', 'and Gym\'s time');
    B.w.toggleTask(aIds.m, aIds.gym);
    ok(await until(() => A.d.querySelector(`#timerStack-d .ltcard-${aIds.m} .timer-display`)?.textContent === '00:00', 6000), 'Gym checked on B: A\'s list timer loses its 45 minutes');

    /* a device still on build 13 opens: it takes the copy in without the hourglass
     * and the times, and writes its copy back (as an older version does) */
    await until(() => A.w.eval('!syncPushTimer'), 3000);
    const C = await boot({ 'focus-app-state': cloud.val.state, 'focus-sync-meta': JSON.stringify({ pushedAt: 1, knownHash: 'stale' }) }, build13);
    eq(C.w.eval('STATE_BUILD'), 13, 'C is on build 13');
    C.signIn();
    ok(await until(() => C.w.eval(`todoLists.find(l => l.id === ${aIds.m})`) && !C.w.eval(`todoLists.find(l => l.id === ${aIds.m}).timed`), 6000), 'C has Morning, without its hourglass (it never knew it)');
    await sleep(2500);
    const lm = x => x.w.eval(`todoLists.find(l => l.id === ${aIds.m})`);
    const gymOf = x => lm(x).tasks.find(t => t.id === aIds.gym);
    ok(lm(A).timed === true && gymOf(A).est === 45, 'A keeps Morning\'s hourglass and Gym\'s time');
    ok(lm(B).timed === true && gymOf(B).est === 45, 'so does B');
    /* C checks Shower off: a change of its own, which A and B take */
    C.w.toggleTask(aIds.m, aIds.shower);
    ok(await until(() => lm(A).tasks.find(t => t.id === aIds.shower).done && lm(B).tasks.find(t => t.id === aIds.shower).done, 8000), 'Shower checked on C reaches A and B');
    ok(lm(A).timed === true && gymOf(A).est === 45 && lm(B).timed === true && gymOf(B).est === 45, 'and still neither loses the hourglass or the time');
    ok(A.d.querySelector(`#timerStack-d .ltcard-${aIds.m}`), 'Morning is still in A\'s Timers');
    /* C is closed (or updated); the next change on A puts them all in the cloud again */
    C.signOut();
    await sleep(300);
    A.w.setTaskEst(aIds.m, aIds.stretch, '5');
    ok(await until(() => { const s = JSON.parse(cloud.val.state); const l = s.todoLists.find(x => x.id === aIds.m); return l.timed === true && l.tasks.find(t => t.id === aIds.gym).est === 45 && l.tasks.find(t => t.id === aIds.stretch).est === 5; }, 8000),
      'with C gone, the cloud has the hourglass and every time again');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
