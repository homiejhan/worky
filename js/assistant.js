/* assistant.js — The assistant: a chat panel that does what a message asks. The
 * chat button in the toolbar (or / on a computer) opens it. A message is typed, or
 * said into the microphone (assistvoice.js writes it down), and read by the quick
 * commands (assistparse.js) or, when it's on, by the local AI (assistai.js);
 * assistdo.js carries out what it asked and says what it did, with Undo. The
 * conversation lives on this page only: it isn't saved or synced. Not in the
 * desktop app's overlay panel. Settings → Assistant is drawn here too. */
import { $, escAttr, isMobileLayout } from './util.js';
import { assistContext, assistVocab, runActions } from './assistdo.js';
import { findDay, quickParse } from './assistparse.js';
import { heardClean } from './assistheard.js';
import {
  AI_MODELS, aiDevice, aiEnsure, aiError, aiLoadPrefs, aiOnChange, aiPrefs, aiProgress, aiRemoveDownload,
  aiSetOn, aiSetSize, aiState, aiActions,
} from './assistai.js';
import {
  VOICE_MODELS, voiceDevice, voiceEnsure, voiceError, voiceLoadPrefs, voiceOnChange, voicePrefs, voiceProgress,
  voiceRecord, voiceRemoveDownload, voiceSetOn, voiceSetSize, voiceState, voiceSupported, voiceTranscribe,
} from './assistvoice.js';
import { overlayApp } from './overlay.js';
import { openSettings } from './settings.js';

export let assistOpen = false;
let assistLog = [];          // { id, who: 'me'|'bot', text, lines, undo, undone, choices, confirm, src, pending }
let assistMsgId = 1;
let assistBusy = false;
let assistReturnFocus = null;
let voiceRec = null;         // the recording under way ({ stop, cancel, done })
let voicePhase = '';         // '' · loading (the first download) · starting (the microphone opening) · listening · writing

const EXAMPLES = ['add milk and eggs to groceries', 'remind me to call mom tomorrow', 'dentist tuesday 3 to 4',
  'spent $12 on lunch', "what's left today?", 'done laundry'];
const MIC_SVG = '<svg class="assist-mic-glyph" width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.5" y="1.8" width="5" height="8.2" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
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
  if (voiceRec) voiceRec.cancel();               // (closing it mid-sentence throws the recording away)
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
  if (m.who === 'me') return `<div class="assist-msg me"${m.heard && m.heard !== m.text ? ` title="Heard: ${escAttr(m.heard)}"` : ''}>${m.spoken ? `<span class="assist-spoken" title="Said into the microphone">${MIC_SVG}</span>` : ''}${escAttr(m.text)}</div>`;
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
      <div class="assist-empty-sub">Add tasks and events, check things off, log spending, run timers, or ask what's left${voiceSupported() ? ': type it, or press the microphone and say it' : ''}. Everything I do shows here, with Undo.</div>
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
async function interpret(text, m, spoken) {
  const ctx = { ...assistContext(), spoken };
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
  if (actions.some(a => a.do === 'voice_on')) {
    voiceSetOn(true);
    fill(m, { lines: [{ kind: 'done', text: 'Turned on voice. Getting it ready (the line above the box says how far); then press the microphone and talk.' }], undo: [], choices: [], confirm: null }, src);
    return;
  }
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

/* Sends a message: the reply comes in below it. spoken: it was said, not typed
 * (heard: the words as the speech model wrote them, before assistheard.js). */
export async function assistantSend(raw, { spoken = false, heard = '' } = {}) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!text || assistBusy) return;
  assistBusy = true;
  assistLog.push({ id: assistMsgId++, who: 'me', text, spoken, heard });
  const m = botMsg({ pending: 'Thinking…' });
  renderAssistant();
  try {
    const got = await interpret(text, m, spoken);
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

/* ───────────────────────── VOICE ───────────────────────── */
function voiceLine(text) {
  const el = $('assistVoiceLine');
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
}
function voiceLoadingText() {
  const { loaded, total } = voiceProgress;
  return total ? `Getting voice ready… ${Math.floor(loaded / total * 100)}% (${mb(loaded)} of ${mb(total)})` : 'Getting voice ready…';
}
function paintMic() {
  const b = $('assistMicBtn');
  if (!b) return;
  b.hidden = !voiceSupported();
  b.classList.toggle('listening', voicePhase === 'listening');
  b.classList.toggle('starting', voicePhase === 'starting');
  b.classList.toggle('busy', voicePhase === 'writing' || voicePhase === 'loading');
  b.setAttribute('aria-pressed', String(voicePhase === 'listening' || voicePhase === 'starting'));
  const label = voicePhase === 'listening' ? 'Done talking' : voicePhase === 'starting' ? 'Stop' : 'Talk to the assistant';
  b.title = label;
  b.setAttribute('aria-label', label);
}
function micErrorText(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Focus isn’t allowed to use the microphone. Allow it in this browser’s settings for the site, then try again.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'There’s no microphone here.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'The microphone is busy in another app.';
  return `The microphone didn’t start: ${(e && e.message) || e}`;
}
function offerVoice() {
  const m = botMsg({});
  const fast = voicePrefs.size === 'fast';
  fill(m, {
    lines: [{ kind: 'info', text: `To talk to me, Focus downloads ${fast ? 'a small' : 'an accurate'} speech model once (${VOICE_MODELS[voicePrefs.size].size}) and runs it on this device, so your voice never leaves it. Settings → Assistant has ${fast ? 'a more accurate one' : 'a smaller, quicker one'} too.` }],
    undo: [], choices: [{ label: 'Turn on voice', actions: [{ do: 'voice_on' }] }], confirm: null,
  }, '');
  renderAssistant();
}
/* The microphone: press, talk, and it stops by itself when you go quiet (or press
 * again). What you said is written down and sent. */
export async function assistMicTap() {
  if (voiceRec) { voiceRec.stop(); return; }        // done talking
  if (voicePhase) return;                            // (still writing the last one down)
  if (!voiceSupported()) { voiceLine('This browser can’t record from a microphone.'); return; }
  if (!voicePrefs.on) { offerVoice(); return; }
  if (voicePrefs.ready !== voicePrefs.size && voiceState !== 'ready') {   // the first download: once it's in, press again
    voicePhase = 'loading'; paintMic(); voiceLine(voiceLoadingText());
    try { await voiceEnsure(); voiceLine('Voice is ready: press the microphone and talk.'); }
    catch (e) { voiceLine(`Voice couldn’t load: ${voiceError || e.message}`); }
    finally { voicePhase = ''; paintMic(); }
    return;
  }
  if (voiceState !== 'ready') voiceEnsure().catch(() => {});   // from this device, while you talk
  voicePhase = 'starting'; paintMic();                // red, and "Listening", only once sound is coming in
  voiceLine('Starting the microphone…');
  const rec = voiceRecord({
    onStart: () => { if (voicePhase !== 'starting') return; voicePhase = 'listening'; paintMic(); voiceLine('Listening… it stops when you do (or press the microphone).'); },
    onLevel: l => $('assistMicBtn')?.style.setProperty('--level', String(Math.round(l * 100) / 100)),
  });
  voiceRec = rec;
  let got;
  try { got = await rec.done; }
  catch (e) { voiceRec = null; voicePhase = ''; paintMic(); voiceLine(micErrorText(e)); return; }
  voiceRec = null;
  if (got.canceled) { voicePhase = ''; paintMic(); voiceLine(''); return; }
  if (!got.heard) { voicePhase = ''; paintMic(); voiceLine('I didn’t hear anything. Press the microphone and try again.'); return; }
  voicePhase = 'writing'; paintMic(); voiceLine('Writing it down…');
  let heard = '';
  try { heard = await voiceTranscribe(got.audio, assistVocab()); }   // (the words you use, for a model that takes a hint)
  catch (e) { voicePhase = ''; paintMic(); voiceLine(`Voice couldn’t load: ${voiceError || e.message}`); return; }
  voicePhase = ''; paintMic(); voiceLine('');
  const text = heardClean(heard);                    // number words as digits, misheard command words put right
  if (!text) { voiceLine('I couldn’t make out the words. Try again, a little closer.'); return; }
  if (assistBusy) {                                  // a reply still coming: it waits in the box
    const input = $('assistInput');
    if (input) input.value = text;
    voiceLine('Press send when the reply above is in.');
    return;
  }
  assistantSend(text, { spoken: true, heard });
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
  /* voice */
  const vToggle = $('assistVoiceToggle');
  if (vToggle) { vToggle.checked = voicePrefs.on; vToggle.disabled = !voiceSupported(); }
  const vSizes = $('assistVoiceSizes');
  if (vSizes) {
    vSizes.innerHTML = Object.entries(VOICE_MODELS).map(([key, m]) => `
      <button class="assist-size ${voicePrefs.size === key ? 'active' : ''}" data-voice-size="${key}" aria-pressed="${voicePrefs.size === key}">
        <span class="assist-size-name">${m.label} <span class="assist-size-gb">${m.size}</span></span>
        <span class="assist-size-note">${m.note}</span>
      </button>`).join('');
  }
  const vStatus = $('assistVoiceStatusS');
  if (vStatus) {
    let s = '';
    if (!voiceSupported()) s = 'This browser can’t record from a microphone.';
    else if (!voicePrefs.on) s = voicePrefs.ready ? 'Off. The speech model is still on this device: Remove it below to free the space.' : 'Off. Nothing has been downloaded.';
    else if (voiceState === 'ready') s = `Ready: ${VOICE_MODELS[voicePrefs.size].label}. Runs on this device's ${voiceDevice === 'webgpu' ? 'graphics chip' : 'processor'}.`;
    else if (voiceState === 'loading') s = `${voiceLoadingText()}. Keep Focus open.`;
    else if (voiceState === 'error') s = `It couldn't load here: ${voiceError}. To try again, switch it off and on.`;
    else s = voicePrefs.ready === voicePrefs.size ? 'On. Press the microphone in the assistant and talk.' : 'On. Downloads when you first press the microphone.';
    vStatus.textContent = s;
    vStatus.classList.toggle('error', voicePrefs.on && voiceState === 'error');
  }
  const vRemove = $('assistVoiceRemoveBtn');
  if (vRemove) vRemove.hidden = !(voicePrefs.ready || voicePrefs.on);
}

/* ───────────────────────── WIRING ───────────────────────── */
function typingInField(el) {
  return !!el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));
}
export function assistantInit() {
  aiLoadPrefs();
  voiceLoadPrefs();
  aiOnChange(() => { if (assistOpen) renderAssistant(); assistRenderSettings(); });
  voiceOnChange(() => {
    assistRenderSettings();
    paintMic();
    if (voiceState === 'loading') voiceLine(voiceLoadingText());
    else if (voiceState === 'ready' && /Getting voice ready/.test($('assistVoiceLine')?.textContent || '')) voiceLine('Voice is ready: press the microphone and talk.');
    else if (voiceState === 'error' && !voicePhase) voiceLine(`Voice couldn’t load: ${voiceError}`);
  });
  if (overlayApp()) return;
  paintMic();
  $('assistMicBtn')?.addEventListener('click', assistMicTap);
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
    if (e.key === 'Escape' && voiceRec) { e.preventDefault(); voiceRec.cancel(); return; }   // (stops listening, keeps the panel)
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
    await aiRemoveDownload(voicePrefs.on || voicePrefs.ready);   // (voice runs on the same engine: it stays while voice is in use)
    assistRenderSettings();
  });
  $('assistVoiceToggle')?.addEventListener('change', e => { voiceSetOn(e.target.checked); assistRenderSettings(); });
  $('assistVoiceSizes')?.addEventListener('click', e => {
    const b = e.target.closest('[data-voice-size]');
    if (b) { voiceSetSize(b.dataset.voiceSize); assistRenderSettings(); }
  });
  $('assistVoiceRemoveBtn')?.addEventListener('click', async () => {
    await voiceRemoveDownload(aiPrefs.on || !!aiPrefs.ready);
    assistRenderSettings();
  });
  assistRenderSettings();
}
