/* assistai.js — The assistant's local AI: a small Qwen3.5 model that runs on this
 * device, for the messages the quick commands can't read (assistparse.js). Off
 * until it's turned on in Settings → Assistant, on each device by itself. Then
 * Transformers.js comes from jsDelivr and the model from Hugging Face, once, into
 * this device's cache (`focus-ai`, which sw.js leaves alone when Focus updates). It
 * runs on the graphics chip (WebGPU), or on the processor where there's none.
 * The model only turns a message into actions; assistdo.js checks them against
 * what's really there before doing anything, and nothing is sent anywhere. */
import { isMobileLayout } from './util.js';
import { ACTION_NAMES } from './assistdo.js';
import { parseLength } from './assistparse.js';

export const AI_LIB_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';
export const AI_CACHE = 'focus-ai';
export const AI_MODELS = {
  small:  { id: 'onnx-community/Qwen3.5-0.8B-ONNX-OPT', label: 'Small', size: 'about 0.6 GB', note: 'Faster. The one for a phone.' },
  better: { id: 'onnx-community/Qwen3.5-2B-ONNX-OPT',   label: 'Better', size: 'about 1.5 GB', note: 'Understands more. For a computer.' },
};
const AI_PREFS_KEY = 'focus-assistant';
let AI_IDLE_MS = 10 * 60 * 1000;            // unloaded after this long unused (a phone: 3 minutes); let: tests shorten it

/* This device's choice: { on, size, ready: the size that has loaded here before } */
export let aiPrefs = { on: false, size: 'small', ready: '' };
/* off · idle (on, not loaded) · loading · ready · error */
export let aiState = 'off';
export let aiProgress = { loaded: 0, total: 0 };
export let aiError = '';
export let aiDevice = '';
let aiEngine = null;
let aiLoading = null;
let aiIdleTimer = null;
let aiQueue = Promise.resolve();
let aiRemoved = false;                        // Remove the download was pressed: a load still under way is thrown away
let aiKeepEngine = false;                     // (and whether voice, assistvoice.js, still needs the engine's files)
const aiListeners = new Set();

export function aiLoadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(AI_PREFS_KEY) || '{}');
    aiPrefs = { on: !!p.on, size: AI_MODELS[p.size] ? p.size : (isMobileLayout() ? 'small' : 'better'), ready: AI_MODELS[p.ready] ? p.ready : '' };
  } catch (e) { aiPrefs = { on: false, size: 'small', ready: '' }; }
  if (!aiPrefs.on) aiState = 'off';
  else if (aiState === 'off') aiState = 'idle';
  return aiPrefs;
}
function aiSavePrefs() { try { localStorage.setItem(AI_PREFS_KEY, JSON.stringify(aiPrefs)); } catch (e) {} }
export function aiOnChange(fn) { aiListeners.add(fn); return () => aiListeners.delete(fn); }
function aiEmit() { aiListeners.forEach(fn => { try { fn(); } catch (e) {} }); }

/* ── loading ── */
/* Transformers.js, imported once (for voice too: assistvoice.js), keeping what it
 * downloads in this device's `focus-ai` cache. */
let aiLibLoad = null;
export function aiLib() {
  if (!aiLibLoad) {
    aiLibLoad = import(AI_LIB_URL)
      .then(T => { T.env.cacheKey = AI_CACHE; T.env.allowLocalModels = false; return T; })
      .catch(e => { aiLibLoad = null; throw new Error(aiReadableError(e, 'lib')); });
  }
  return aiLibLoad;
}
/* Deletes downloaded files from the `focus-ai` cache: those of these models, or
 * (all) everything, the engine too. */
export async function aiCacheForget(modelIds, all) {
  if (typeof caches === 'undefined') return;
  try {
    if (all) { await caches.delete(AI_CACHE); return; }
    const c = await caches.open(AI_CACHE);
    const reqs = await c.keys();
    await Promise.all(reqs.filter(r => modelIds.some(id => r.url.includes(`/${id}/`))).map(r => c.delete(r)));
  } catch (e) {}
}
export async function aiPickDevice() {
  try {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch (e) {}
  return 'wasm';
}
/* What went wrong, in words for Settings. */
export function aiReadableError(err, stage) {
  const msg = String((err && err.message) || err || '');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'this device is offline (it needs the internet once, to download)';
  if (stage === 'lib') return 'the AI engine didn\'t download (from jsDelivr)';
  if (/fetch|network|locate file|load failed|tokenizer_class|status|\b40[34]\b|cors|unauthori[sz]ed/i.test(msg)) return 'the model didn\'t download (from Hugging Face)';
  if (/memory|alloc|out of|oom|buffer size|too large|quota/i.test(msg)) return 'there isn\'t enough memory for it here (try Small)';
  return msg.slice(0, 160) || 'something went wrong';
}
export const aiIsDownloadError = e => /fetch|network|locate file|load failed|tokenizer_class|status|\b40[34]\b/i.test(String((e && e.message) || e));

/* The engine: Transformers.js with one Qwen3.5 model, text only (the vision part
 * isn't downloaded). generate(prompt) → the reply's text. */
/* A Transformers.js progress_callback that adds up all the files: onProgress({ loaded, total }). */
export function aiProgressAdder(onProgress) {
  const files = new Map();
  return p => {
    if (!p || !p.file) return;
    if (p.status === 'progress' && p.total) files.set(p.file, { loaded: p.loaded || 0, total: p.total });
    else if (p.status === 'done' && files.has(p.file)) { const f = files.get(p.file); f.loaded = f.total; }
    let loaded = 0, total = 0;
    files.forEach(f => { loaded += f.loaded; total += f.total; });
    onProgress({ loaded, total });
  };
}
async function loadEngine(size, onProgress) {
  const T = await aiLib();
  let device = await aiPickDevice();
  const id = AI_MODELS[size].id;
  const progress_callback = aiProgressAdder(onProgress);
  const load = dev => T.AutoModelForCausalLM.from_pretrained(id, { dtype: { embed_tokens: 'q4', decoder_model_merged: 'q4' }, device: dev, progress_callback });
  let tokenizer, model;
  try {
    tokenizer = await T.AutoTokenizer.from_pretrained(id, { progress_callback });
    try { model = await load(device); }
    catch (e) {                                  // the graphics chip can't run it: the processor can, more slowly
      if (device !== 'webgpu' || aiIsDownloadError(e)) throw e;
      device = 'wasm';
      model = await load(device);
    }
  } catch (e) { throw new Error(aiReadableError(e, 'model')); }
  return {
    device,
    async generate(prompt, maxNew = 220) {
      const inputs = tokenizer(prompt, { add_special_tokens: false });
      const out = await model.generate({ ...inputs, max_new_tokens: maxNew, do_sample: false });
      const n = inputs.input_ids.dims[1];
      return tokenizer.batch_decode(out.slice(null, [n, null]), { skip_special_tokens: true })[0] || '';
    },
    async dispose() { try { await model.dispose(); } catch (e) {} },
  };
}
let aiLoader = loadEngine;                   // (let: tests put in a stand-in engine)

/* The engine, loading it first if need be (once, however many ask). */
export function aiEnsure() {
  if (!aiPrefs.on) return Promise.reject(new Error('Local AI is off'));
  if (aiEngine) { aiTouch(); return Promise.resolve(aiEngine); }
  if (aiLoading) return aiLoading;
  const size = aiPrefs.size;
  aiState = 'loading'; aiError = ''; aiProgress = { loaded: 0, total: 0 };
  aiEmit();
  try { navigator.storage?.persist?.(); } catch (e) {}   // so the browser keeps the download
  aiLoading = aiLoader(size, p => { aiProgress = p; aiEmit(); })
    .then(engine => {
      aiLoading = null;
      if (!aiPrefs.on || aiPrefs.size !== size) {          // changed meanwhile
        engine.dispose();
        if (aiRemoved) aiCacheForget(Object.values(AI_MODELS).map(m => m.id), !aiKeepEngine);   // (what it saved after the delete)
        return aiEnsure();
      }
      aiEngine = engine;
      aiDevice = engine.device || '';
      aiState = 'ready';
      if (aiPrefs.ready !== size) { aiPrefs.ready = size; aiSavePrefs(); }
      aiTouch();
      aiEmit();
      return engine;
    })
    .catch(err => {
      aiLoading = null;
      aiState = aiPrefs.on ? 'error' : 'off';
      aiError = (err && err.message) || String(err);
      aiEmit();
      throw err;
    });
  return aiLoading;
}
function aiTouch() {
  clearTimeout(aiIdleTimer);
  aiIdleTimer = setTimeout(aiUnload, isMobileLayout() ? Math.min(AI_IDLE_MS, 3 * 60 * 1000) : AI_IDLE_MS);
}
/* Frees the model's memory; it loads again from this device's cache when needed. */
export async function aiUnload() {
  clearTimeout(aiIdleTimer);
  const e = aiEngine;
  aiEngine = null;
  if (aiState === 'ready') aiState = aiPrefs.on ? 'idle' : 'off';
  aiEmit();
  if (e) await e.dispose();
}

export function aiSetOn(on) {
  aiPrefs.on = !!on;
  if (aiPrefs.on) aiRemoved = false;
  aiSavePrefs();
  if (!aiPrefs.on) { aiUnload(); aiState = 'off'; aiError = ''; aiEmit(); return; }
  if (aiState === 'off' || aiState === 'error') aiState = 'idle';
  aiEmit();
  aiEnsure().catch(() => {});
}
export function aiSetSize(size) {
  if (!AI_MODELS[size] || size === aiPrefs.size) return;
  aiPrefs.size = size;
  aiSavePrefs();
  aiUnload().then(() => { if (aiPrefs.on) aiEnsure().catch(() => {}); });
}
/* Deletes the downloaded model from this device, and turns it off. keepEngine:
 * voice still uses Transformers.js and its runtime, so they stay. */
export async function aiRemoveDownload(keepEngine = false) {
  aiRemoved = true;
  aiKeepEngine = !!keepEngine;
  aiPrefs.on = false;
  aiPrefs.ready = '';
  aiSavePrefs();
  await aiUnload();
  aiState = 'off'; aiError = '';
  await aiCacheForget(Object.values(AI_MODELS).map(m => m.id), !keepEngine);
  aiEmit();
}

/* ── the prompt ── */
const DAY_FMT = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };
function nowLine(now) {
  const h = now.getHours(), m = String(now.getMinutes()).padStart(2, '0');
  return `${now.toLocaleDateString('en-US', DAY_FMT)}, ${h % 12 || 12}:${m} ${h >= 12 ? 'pm' : 'am'}`;
}
const AI_RULES = `You turn messages to Focus, a day planner, into JSON actions. Reply with one JSON object and nothing else.

Actions ("do" and its fields):
add_task: text, list (one of the Lists, or null for Day by Day), date ("today", "friday", "2026-12-22" or null)
check_task: task (its words), done (true checks it off, false unchecks it)
remove_task: task (a task or calendar event to delete)
set_estimate: task (a Daily task), minutes
timer: timer (a timer's name, or "all"), op ("start", "pause" or "reset")
time_list: list (a Daily list), on (true puts it on Timers, false takes it off)
add_event: title, date, start ("15:00"), end ("16:00" or null)
spend: amount (a number), title (what it was for)
open: view ("home", "timers", "lists", "daily", "calendar", "budget", "digest" or "settings")
woke_up: no fields; the user just got up
ask: about ("tasks", "time", "budget", "calendar", "timers", or "day" for a whole day: events and tasks), date (or null)
reply: text, a short answer when nothing above fits

One action per request in the message. Use the user's own words for names. Never make up tasks.`;
const AI_EXAMPLES = [
  ['add eggs and bread to groceries',
    { actions: [{ do: 'add_task', text: 'eggs', list: 'Groceries', date: null }, { do: 'add_task', text: 'bread', list: 'Groceries', date: null }] }],
  ['got the dentist next tuesday at 3, remind me to pick up the prescription after',
    { actions: [{ do: 'add_event', title: 'Dentist', date: 'next tuesday', start: '15:00', end: null }, { do: 'add_task', text: 'pick up the prescription', list: null, date: 'next tuesday' }] }],
  ['finished my workout and spent 6 bucks on a smoothie',
    { actions: [{ do: 'check_task', task: 'workout', done: true }, { do: 'spend', amount: 6, title: 'smoothie' }] }],
  ['laundry should take like 45 minutes', { actions: [{ do: 'set_estimate', task: 'laundry', minutes: 45 }] }],
  ['taking a break, pause everything', { actions: [{ do: 'timer', timer: 'all', op: 'pause' }] }],
  ['how am I doing on money today', { actions: [{ do: 'ask', about: 'budget', date: null }] }],
  ['anything going on tomorrow afternoon?', { actions: [{ do: 'ask', about: 'calendar', date: 'tomorrow' }] }],
  ['thanks!', { actions: [{ do: 'reply', text: "You're welcome!" }] }],
];
function turn(role, text) { return `<|im_start|>${role}\n${text}<|im_end|>\n`; }
const NO_THINK = '<think>\n\n</think>\n\n';
/* The whole prompt, in Qwen's chat format with thinking off. */
export function aiPrompt(message, ctx) {
  const now = ctx.now || new Date();
  const custom = (ctx.lists || []).filter(l => !l.daily).map(l => l.title);
  const daily = (ctx.lists || []).filter(l => l.daily).map(l => l.title);
  const spoken = ctx.spoken ? '\nThis message was spoken and written down by speech recognition, so a word may be misheard: read a name as the closest of the Lists, Daily lists and Timers above, and a number as the user most likely meant it.' : '';
  const system = `${AI_RULES}\n\nNow: ${nowLine(now)}.\nLists: ${custom.join(', ') || 'none'}.\nDaily lists (routines): ${daily.join(', ') || 'none'}.\nTimers: ${(ctx.timers || []).join(', ') || 'none'}.${spoken}`;
  let p = turn('system', system);
  AI_EXAMPLES.forEach(([u, a]) => { p += turn('user', u) + `<|im_start|>assistant\n${NO_THINK}${JSON.stringify(a)}<|im_end|>\n`; });
  return p + turn('user', String(message).slice(0, 600)) + `<|im_start|>assistant\n${NO_THINK}`;
}

/* ── reading the reply ── */
/* The first JSON object (or array) in the text, or null. */
export function aiJson(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  const start = s.search(/[{[]/);
  if (start < 0) return null;
  for (let end = s.length; end > start; end--) {
    const ch = s[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try { return JSON.parse(s.slice(start, end)); } catch (e) {}
  }
  return null;
}
const str = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const opt = v => { const s = str(v); return s && !/^(null|none|undefined|n\/a)$/i.test(s) ? s : undefined; };
const yes = v => !(v === false || /^(false|no|0)$/i.test(str(v)));
/* One action as the model wrote it, checked and tidied: the shape assistdo.js runs, or null. */
function fixAction(a) {
  if (!a || typeof a !== 'object') return null;
  const kind = str(a.do || a.action || a.type).toLowerCase();
  if (!ACTION_NAMES.includes(kind)) return null;
  switch (kind) {
    case 'add_task': return opt(a.text) ? { do: kind, text: opt(a.text), list: opt(a.list), date: opt(a.date) } : null;
    case 'check_task': return opt(a.task) ? { do: kind, task: opt(a.task), done: yes(a.done ?? true) } : null;
    case 'remove_task': return opt(a.task) ? { do: kind, task: opt(a.task) } : null;
    case 'set_estimate': {
      const minutes = typeof a.minutes === 'number' ? a.minutes : parseLength(str(a.minutes));
      return opt(a.task) && minutes > 0 ? { do: kind, task: opt(a.task), minutes: Math.round(minutes) } : null;
    }
    case 'timer': {
      const op = { start: 'start', resume: 'start', begin: 'start', pause: 'pause', stop: 'pause', reset: 'reset', restart: 'reset' }[str(a.op).toLowerCase()];
      return op ? { do: kind, timer: opt(a.timer) || 'all', op } : null;
    }
    case 'time_list': return opt(a.list) ? { do: kind, list: opt(a.list), on: yes(a.on ?? true) } : null;
    case 'add_event': return opt(a.title) ? { do: kind, title: opt(a.title), date: opt(a.date), start: opt(a.start), end: opt(a.end) } : null;
    case 'spend': {
      const amount = Number(str(a.amount).replace(/[$,\s]/g, ''));
      return amount > 0 ? { do: kind, amount, title: opt(a.title) || 'Purchase' } : null;
    }
    case 'open': return opt(a.view) ? { do: kind, view: opt(a.view).toLowerCase() } : null;
    case 'woke_up': return { do: kind };
    case 'ask': {
      const about = str(a.about).toLowerCase();
      return ['tasks', 'time', 'budget', 'calendar', 'timers', 'day'].includes(about) ? { do: kind, about, date: opt(a.date) } : null;
    }
    case 'reply': return opt(a.text) ? { do: kind, text: opt(a.text).slice(0, 400) } : null;
    default: return null;
  }
}
export function aiNormalize(obj) {
  const list = Array.isArray(obj) ? obj : Array.isArray(obj?.actions) ? obj.actions : obj && (obj.do || obj.action) ? [obj] : [];
  return list.map(fixAction).filter(Boolean).slice(0, 8);
}

/* What the model makes of a message: checked actions ([] when it made nothing of it).
 * One at a time: a second message waits for the first. */
export function aiActions(message, ctx) {
  const run = aiQueue.then(async () => {
    const engine = await aiEnsure();
    let text;
    try { text = await engine.generate(aiPrompt(message, ctx)); }
    catch (e) {                                  // (a lost graphics device, memory): off until switched on again
      await aiUnload();
      aiState = 'error'; aiError = aiReadableError(e, 'run');
      aiEmit();
      throw e;
    }
    aiTouch();
    return aiNormalize(aiJson(text));
  });
  aiQueue = run.catch(() => {});
  return run;
}
