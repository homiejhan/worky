/* assistant.js — The assistant: a chat panel that does what a message asks. The
 * chat button in the toolbar (or / on a computer) opens it. A message is read by
 * the quick commands (assistparse.js) or, when it's on, by the local AI
 * (assistai.js); assistdo.js carries out what it asked and says what it did, with
 * Undo. The conversation lives on this page only: it isn't saved or synced. Not in
 * the desktop app's overlay panel. Settings → Assistant is drawn here too. */
import { $, escAttr, isMobileLayout } from './util.js';
import { assistContext, runActions } from './assistdo.js';
import { findDay, quickParse } from './assistparse.js';
import {
  AI_MODELS, aiDevice, aiEnsure, aiError, aiLoadPrefs, aiOnChange, aiPrefs, aiProgress, aiRemoveDownload,
  aiSetOn, aiSetSize, aiState, aiActions,
} from './assistai.js';
import { overlayApp } from './overlay.js';
import { openSettings } from './settings.js';

export let assistOpen = false;
let assistLog = [];          // { id, who: 'me'|'bot', text, lines, undo, undone, choices, confirm, src, pending }
let assistMsgId = 1;
let assistBusy = false;
let assistReturnFocus = null;

const EXAMPLES = ['add milk and eggs to groceries', 'remind me to call mom tomorrow', 'dentist tuesday 3 to 4',
  'spent $12 on lunch', "what's left today?", 'done laundry'];
const KIND_ICON = {
  done: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.2l2.2 2.2 4.8-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 3v3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="6" cy="9" r=".9" fill="currentColor"/></svg>',
};

/* ───────────────────────── PANEL ───────────────────────── */
export function assistantOpen() {
  const panel = $('assistPanel');
  if (!panel || overlayApp()) return;
  if (!assistOpen) assistReturnFocus = document.activeElement;
  assistOpen = true;
  panel.hidden = false;
  document.documentElement.classList.add('assist-open');
  $('assistBtn')?.setAttribute('aria-expanded', 'true');
  renderAssistant();
  assistFitKeyboard();
  setTimeout(() => $('assistInput')?.focus(), 30);
  if (aiPrefs.on && aiState !== 'error') aiEnsure().catch(() => {});   // ready by the time something needs it
}
export function assistantClose() {
  const panel = $('assistPanel');
  if (!panel) return;
  assistOpen = false;
  panel.hidden = true;
  document.documentElement.classList.remove('assist-open');
  $('assistBtn')?.setAttribute('aria-expanded', 'false');
  if (assistReturnFocus && document.contains(assistReturnFocus)) { try { assistReturnFocus.focus(); } catch (e) {} }
  assistReturnFocus = null;
}
export function assistantToggle() { if (assistOpen) assistantClose(); else assistantOpen(); }

/* The phone's sheet sits on the keyboard, not under it: the page itself never
 * scrolls (views.js holds it still), so the sheet moves up by the keyboard's height. */
function assistFitKeyboard() {
  const vv = window.visualViewport;
  const panel = $('assistPanel');
  if (!vv || !panel || !assistOpen) return;
  const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  panel.style.setProperty('--assist-kb', `${kb}px`);
  panel.style.setProperty('--assist-vh', `${Math.round(vv.height)}px`);
  panel.style.setProperty('--assist-safe', kb > 40 ? '0px' : 'var(--safe-bottom)');
}

function modeText() {
  if (!aiPrefs.on) return 'Quick commands';
  if (aiState === 'loading') return aiProgress.total ? `Local AI · ${Math.floor(aiProgress.loaded / aiProgress.total * 100)}%` : 'Local AI · loading';
  if (aiState === 'error') return 'Quick commands · AI didn’t load';
  return 'Local AI';
}
function linesHtml(m) {
  return m.lines.map(l => `<div class="assist-line ${l.kind}">${KIND_ICON[l.kind] ? `<span class="assist-ico">${KIND_ICON[l.kind]}</span>` : ''}<span>${escAttr(l.text).replace(/\n/g, '<br>')}</span></div>`).join('');
}
function msgHtml(m) {
  if (m.who === 'me') return `<div class="assist-msg me">${escAttr(m.text)}</div>`;
  if (m.pending) return `<div class="assist-msg bot pending"><span class="assist-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${escAttr(m.pending)}</span></div>`;
  const undo = m.undo && m.undo.length
    ? `<div class="assist-acts">${m.undone ? '<span class="assist-undone">Undone</span>' : `<button class="assist-chip" data-assist-undo="${m.id}">Undo</button>`}</div>` : '';
  const choices = m.choices && m.choices.length && !m.chosen
    ? `<div class="assist-choices">${m.choices.map((c, i) => `<button class="assist-chip" data-assist-choice="${m.id}:${i}">${escAttr(c.label)}</button>`).join('')}</div>` : '';
  const confirm = m.confirm && !m.chosen
    ? `<div class="assist-confirm"><span>${escAttr(m.confirm.text)}</span><span class="assist-confirm-btns"><button class="assist-chip danger" data-assist-confirm="${m.id}">${escAttr(m.confirm.yes)}</button><button class="assist-chip" data-assist-cancel="${m.id}">Keep it</button></span></div>` : '';
  const src = m.src === 'ai' ? '<span class="assist-src">read by Local AI</span>' : '';
  return `<div class="assist-msg bot">${linesHtml(m)}${confirm}${choices}${undo}${src}</div>`;
}
function emptyHtml() {
  return `
    <div class="assist-empty">
      <div class="assist-empty-title">Tell Focus what to do</div>
      <div class="assist-empty-sub">Add tasks and events, check things off, log spending, run timers, or ask what's left. Everything I do shows here, with Undo.</div>
      <div class="assist-examples">${EXAMPLES.map(x => `<button class="assist-chip" data-assist-example="${escAttr(x)}">${escAttr(x)}</button>`).join('')}</div>
    </div>`;
}
export function renderAssistant() {
  const mode = $('assistMode');
  if (mode) {
    mode.textContent = modeText();
    mode.classList.toggle('ai', aiPrefs.on && aiState !== 'error');
  }
  const log = $('assistLog');
  if (!log) return;
  log.innerHTML = assistLog.length ? assistLog.map(msgHtml).join('') : emptyHtml();
  log.scrollTop = log.scrollHeight;
  const send = $('assistSendBtn');
  if (send) send.disabled = assistBusy;
}

/* ───────────────────────── MESSAGES ───────────────────────── */
function botMsg(fields) {
  const m = { id: assistMsgId++, who: 'bot', lines: [], undo: [], choices: [], confirm: null, ...fields };
  assistLog.push(m);
  return m;
}
function fill(m, res, src) {
  m.pending = '';
  m.lines = res.lines;
  m.undo = res.undo;
  m.choices = res.choices;
  m.confirm = res.confirm;
  m.src = src;
  if (!m.lines.length && !m.confirm && !m.choices.length) m.lines = [{ kind: 'info', text: 'Done.' }];
}
/* Several verbs, or more than one sentence: the quick commands would take only part
 * of it, so the local AI reads it when it's on. */
export function looksComplex(text) {
  const verbs = (String(text).match(/\b(add|remind|schedule|book|start|pause|stop|reset|check|mark|delete|remove|spent|paid|bought|log|open|uncheck|finished|put|take|cancel)\b/gi) || []).length;
  return verbs >= 2 || /;|\.\s+\w|\b(then|also|after that)\b/i.test(text) || String(text).trim().split(/\s+/).length > 16;
}
function pendingText() {
  if (aiState === 'loading') {
    const { loaded, total } = aiProgress;
    return total ? `Loading the AI model… ${Math.floor(loaded / total * 100)}% (${mb(loaded)} of ${mb(total)})` : 'Loading the AI model…';
  }
  return 'Thinking…';
}
function mb(n) { return n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`; }

/* What a message asks for: { actions, src } or null. */
async function interpret(text, m) {
  const ctx = assistContext();
  const quick = quickParse(text, ctx);
  if (quick && (quick.multi || !(aiPrefs.on && looksComplex(text)))) return { actions: quick.actions, src: 'quick' };
  if (aiPrefs.on && aiState !== 'error') {           // (after a failed load: until it's switched off and on again)
    m.pending = pendingText();
    renderAssistant();
    const off = aiOnChange(() => { if (m.pending) { m.pending = pendingText(); renderAssistant(); } });
    try {
      const actions = await aiActions(text, ctx);
      if (actions.length) return { actions, src: 'ai' };
    } catch (e) { /* falls back to the quick commands below; Settings shows why */ }
    finally { off(); }
  }
  return quick ? { actions: quick.actions, src: 'quick' } : null;
}
function notUnderstood(text) {
  const out = { lines: [{ kind: 'info', text: 'I didn’t catch that.' }], undo: [], choices: [], confirm: null };
  const isQuestion = /\?\s*$/.test(text) || /^(what|when|how|why|who|which|where|is|are|do|does|can|could|should)\b/i.test(text);
  if (!isQuestion && text.split(/\s+/).length <= 10) {
    const day = findDay(text);
    const task = (day ? day.rest : text).replace(/[.!]+$/, '').trim();
    if (task) out.choices.push({ label: `Add “${task}” to Day by Day${day ? '' : ' for today'}`, actions: [{ do: 'add_task', text: task, date: day ? day.key : undefined }] });
  }
  out.lines.push({ kind: 'info', text: aiPrefs.on ? 'Say “help” to see what I understand.' : 'Say “help” to see what I understand, or turn on Local AI (Settings → Assistant) so I understand more.' });
  if (!aiPrefs.on) out.choices.push({ label: 'Open Settings → Assistant', actions: [{ do: 'open_assistant_settings' }] });
  return out;
}
function undoLast() {
  const m = [...assistLog].reverse().find(x => x.who === 'bot' && x.undo && x.undo.length && !x.undone);
  if (!m) return { lines: [{ kind: 'info', text: 'There’s nothing for me to undo.' }], undo: [], choices: [], confirm: null };
  runUndo(m);
  return { lines: [{ kind: 'done', text: `Undid: ${m.lines.filter(l => l.kind === 'done').map(l => l.text).join('; ')}` }], undo: [], choices: [], confirm: null };
}
function runUndo(m) {
  if (!m || m.undone) return;
  [...m.undo].reverse().forEach(fn => { try { fn(); } catch (e) {} });
  m.undone = true;
}
async function runFor(m, actions, src) {
  if (actions.some(a => a.do === 'undo')) { fill(m, undoLast(), src); return; }
  if (actions.some(a => a.do === 'open_assistant_settings')) {
    assistantClose();
    openSettings('assistant');
    fill(m, { lines: [{ kind: 'done', text: 'Opened Settings → Assistant' }], undo: [], choices: [], confirm: null }, src);
    return;
  }
  const res = await runActions(actions);
  fill(m, res, src);
  if (res.close && isMobileLayout()) assistantClose();
}

/* Sends a message: the reply comes in below it. */
export async function assistantSend(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!text || assistBusy) return;
  assistBusy = true;
  assistLog.push({ id: assistMsgId++, who: 'me', text });
  const m = botMsg({ pending: 'Thinking…' });
  renderAssistant();
  try {
    const got = await interpret(text, m);
    if (!got) fill(m, notUnderstood(text), '');
    else await runFor(m, got.actions, got.src);
  } catch (e) {
    fill(m, { lines: [{ kind: 'warn', text: `Something went wrong: ${e && e.message ? e.message : e}` }], undo: [], choices: [], confirm: null }, '');
  } finally {
    assistBusy = false;
    if (assistLog.length > 60) assistLog = assistLog.slice(-60);
    renderAssistant();
  }
}
async function runChoice(m, actions) {
  if (assistBusy) return;
  m.chosen = true;
  assistBusy = true;
  const r = botMsg({ pending: 'Thinking…' });
  renderAssistant();
  try { await runFor(r, actions, ''); }
  finally { assistBusy = false; renderAssistant(); }
}

/* ───────────────────────── SETTINGS → ASSISTANT ───────────────────────── */
export function assistRenderSettings() {
  const toggle = $('assistAiToggle');
  if (toggle) toggle.checked = aiPrefs.on;
  const sizes = $('assistAiSizes');
  if (sizes) {
    sizes.innerHTML = Object.entries(AI_MODELS).map(([key, m]) => `
      <button class="assist-size ${aiPrefs.size === key ? 'active' : ''}" data-assist-size="${key}" aria-pressed="${aiPrefs.size === key}">
        <span class="assist-size-name">${m.label} <span class="assist-size-gb">${m.size}</span></span>
        <span class="assist-size-note">${m.note}</span>
      </button>`).join('');
  }
  const status = $('assistAiStatus');
  if (status) {
    let s = '';
    if (!aiPrefs.on) s = aiPrefs.ready ? 'Off. The model is still on this device: Remove it below to free the space.' : 'Off. Nothing has been downloaded.';
    else if (aiState === 'loading') {
      const { loaded, total } = aiProgress;
      s = total ? `Getting the model ready… ${Math.floor(loaded / total * 100)}% (${mb(loaded)} of ${mb(total)}). Keep Focus open.` : 'Getting the model ready…';
    } else if (aiState === 'ready') s = `Ready. Runs on this device's ${aiDevice === 'webgpu' ? 'graphics chip' : 'processor (slower: this browser has no WebGPU)'}.`;
    else if (aiState === 'error') s = `It couldn't load here: ${aiError}. Quick commands still work. To try again, switch it off and on.`;
    else s = aiPrefs.ready ? 'On. Loads from this device when you open the assistant.' : 'On. Downloads when you open the assistant.';
    status.textContent = s;
    status.classList.toggle('error', aiPrefs.on && aiState === 'error');
  }
  const remove = $('assistAiRemoveBtn');
  if (remove) remove.hidden = !(aiPrefs.ready || aiPrefs.on);
}

/* ───────────────────────── WIRING ───────────────────────── */
function typingInField(el) {
  return !!el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));
}
export function assistantInit() {
  aiLoadPrefs();
  aiOnChange(() => { if (assistOpen) renderAssistant(); assistRenderSettings(); });
  if (overlayApp()) return;
  $('assistBtn')?.addEventListener('click', assistantToggle);
  $('assistCloseBtn')?.addEventListener('click', assistantClose);
  $('assistScrim')?.addEventListener('click', assistantClose);
  const input = $('assistInput');
  $('assistForm')?.addEventListener('submit', e => {
    e.preventDefault();
    const v = input?.value || '';
    if (input) { input.value = ''; input.style.height = ''; }
    assistantSend(v);
  });
  input?.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('assistForm')?.requestSubmit(); }
  });
  input?.addEventListener('input', () => { input.style.height = ''; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; });
  $('assistLog')?.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.assistExample) { if (input) { input.value = d.assistExample; input.focus(); } return; }
    if (d.assistUndo) {
      const m = assistLog.find(x => x.id === Number(d.assistUndo));
      runUndo(m);
      renderAssistant();
      return;
    }
    if (d.assistChoice) {
      const [id, i] = d.assistChoice.split(':').map(Number);
      const m = assistLog.find(x => x.id === id);
      if (m && m.choices[i]) runChoice(m, m.choices[i].actions);
      return;
    }
    if (d.assistConfirm) {
      const m = assistLog.find(x => x.id === Number(d.assistConfirm));
      if (m && m.confirm) runChoice(m, m.confirm.actions);
      return;
    }
    if (d.assistCancel) {
      const m = assistLog.find(x => x.id === Number(d.assistCancel));
      if (m) { m.chosen = true; m.lines = [...m.lines, { kind: 'info', text: 'Kept it.' }]; renderAssistant(); }
    }
  });
  window.visualViewport?.addEventListener('resize', assistFitKeyboard);
  window.visualViewport?.addEventListener('scroll', assistFitKeyboard);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && assistOpen && !document.querySelector('.modal-overlay.show')) { e.preventDefault(); assistantClose(); return; }
    if (e.key === '/' && !assistOpen && !e.metaKey && !e.ctrlKey && !e.altKey && !typingInField(e.target)
        && !document.querySelector('.modal-overlay.show')) {
      e.preventDefault();
      assistantOpen();
    }
  });
  /* Settings → Assistant */
  $('assistAiToggle')?.addEventListener('change', e => { aiSetOn(e.target.checked); assistRenderSettings(); });
  $('assistAiSizes')?.addEventListener('click', e => {
    const b = e.target.closest('[data-assist-size]');
    if (b) { aiSetSize(b.dataset.assistSize); assistRenderSettings(); }
  });
  $('assistAiRemoveBtn')?.addEventListener('click', async () => {
    await aiRemoveDownload();
    assistRenderSettings();
  });
  assistRenderSettings();
}
