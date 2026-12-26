/* assistvoice.js — Talking to the assistant. The microphone records what you say
 * (it stops by itself when you go quiet, or when you press it again), a speech
 * model on this device writes it down, and assistant.js sends it like a typed
 * message. Two models, both English: Fast is Moonshine (made for short speech,
 * light enough for a phone: a phone starts with it), Accurate is Whisper small
 * (gets more words right, heavier: a computer starts with it), chosen by measuring
 * them on spoken commands (tests/voice-eval). Run by Transformers.js like the local
 * AI (assistai.js): off until it's turned on, on each device by itself, downloaded
 * from Hugging Face once into the same cache. The recording never leaves the device
 * and isn't kept. */
import { isMobileLayout } from './util.js';
import { aiCacheForget, aiIsDownloadError, aiLib, aiPickDevice, aiProgressAdder, aiReadableError } from './assistai.js';
import { voicePrompt } from './assistvocab.js';

/* dtype per device as in Transformers.js's own demos (moonshine-web, realtime-whisper-webgpu):
 * the encoder in full precision, the decoder 4-bit on the graphics chip, 8-bit on the processor. */
export const VOICE_MODELS = {
  fast: {
    id: 'onnx-community/moonshine-base-ONNX', label: 'Fast', size: 'about 0.15 GB', note: 'Quick, and light enough for a phone.',
    dtype: { webgpu: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, wasm: { encoder_model: 'fp32', decoder_model_merged: 'q8' } },
    /* Moonshine writes at most ~6 tokens a second of audio, counted in whole seconds: short commands get room of their own */
    options: secs => ({ max_new_tokens: Math.max(16, Math.ceil(secs * 8) + 8) }),
  },
  accurate: {   /* 0.6 GB on the graphics chip; on the processor, 8-bit, 0.25 GB */
    id: 'onnx-community/whisper-small.en', label: 'Accurate', size: 'up to 0.6 GB', note: 'Gets the most words right, and your names. Best on a computer.',
    dtype: { webgpu: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, wasm: { encoder_model: 'q8', decoder_model_merged: 'q8' } },
    options: secs => ({ max_new_tokens: Math.min(96, Math.max(24, Math.ceil(secs * 6) + 12)) }),   // (and no runaway on a long pause)
    prompt: true,    // told the names you use (assistvocab.js): names heard right 60% → 90% on new commands, commands right 79% → 86% (tests/voice-eval/v2)
  },
};
const VOICE_PREFS_KEY = 'focus-assistant-voice';
const RATE = 16000;                          // what the model listens at
let VOICE_IDLE_MS = 10 * 60 * 1000;          // unloaded after this long unused (a phone: 3 minutes)

/* This device's choice: { on, size: fast/accurate, ready: the size that has loaded here before } */
export let voicePrefs = { on: false, size: 'fast', ready: '' };
/* off · idle (on, not loaded) · loading · ready · error */
export let voiceState = 'off';
export let voiceProgress = { loaded: 0, total: 0 };
export let voiceError = '';
export let voiceDevice = '';
let voiceEngine = null;
let voiceLoading = null;
let voiceIdleTimer = null;
const voiceListeners = new Set();

/* Before you choose: Accurate on a computer, Fast on a phone. Measured on 729 spoken
 * commands (tests/voice-eval/REPORT.md): Whisper small did what was said 96% of the
 * time, Moonshine 92%, but Whisper ran about 7× slower: likely too slow on a phone. */
function voiceDefaultSize() { return isMobileLayout() ? 'fast' : 'accurate'; }
export function voiceLoadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(VOICE_PREFS_KEY) || '{}');
    const ready = p.ready === true ? 'fast' : (VOICE_MODELS[p.ready] ? p.ready : '');   // (true: before there were two)
    voicePrefs = { on: !!p.on, size: VOICE_MODELS[p.size] ? p.size : ready || voiceDefaultSize(), ready };   // one downloaded here stays
  } catch (e) { voicePrefs = { on: false, size: voiceDefaultSize(), ready: '' }; }
  if (!voicePrefs.on) voiceState = 'off';
  else if (voiceState === 'off') voiceState = 'idle';
  return voicePrefs;
}
function voiceSavePrefs() { try { localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(voicePrefs)); } catch (e) {} }
export function voiceOnChange(fn) { voiceListeners.add(fn); return () => voiceListeners.delete(fn); }
function voiceEmit() { voiceListeners.forEach(fn => { try { fn(); } catch (e) {} }); }
/* This browser can record from a microphone (an https page with Web Audio). */
export function voiceSupported() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
    && typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
}

/* ── the speech model ── */
/* The engine: transcribe(Float32Array at 16 kHz) → the words. */
async function loadVoiceEngine(onProgress, size) {
  const T = await aiLib();
  const M = VOICE_MODELS[size] || VOICE_MODELS.fast;
  let device = await aiPickDevice();
  const progress_callback = aiProgressAdder(onProgress);
  const make = dev => T.pipeline('automatic-speech-recognition', M.id, { device: dev, dtype: M.dtype[dev], progress_callback });
  let asr;
  try {
    try { asr = await make(device); }
    catch (e) {                                  // the graphics chip can't run it: the processor can
      if (device !== 'webgpu' || aiIsDownloadError(e)) throw e;
      device = 'wasm';
      asr = await make(device);
    }
    await asr(new Float32Array(RATE));          // the first run sets the graphics chip up: done now, not on your first words
  } catch (e) { throw new Error(aiReadableError(e, 'model').replace('(try Small)', '')); }
  return {
    device,
    async transcribe(audio, prompt = '') {
      const opts = M.options(audio.length / RATE);
      const out = M.prompt && prompt ? await whisperWithPrompt(asr, audio, prompt, opts.max_new_tokens) : await asr(audio, opts);
      return String((out && out.text) || '').replace(/\s+/g, ' ').trim();
    },
    async dispose() { try { await asr.dispose(); } catch (e) {} },
  };
}
/* Whisper with the words this device knows (assistvocab.js) as its prompt: the start
 * tokens the model would use anyway, after <|startofprev|> and the prompt, and only the
 * tokens after them read back (the pipeline would write the prompt out with the words).
 * Measured with tests/voice-eval/transcribe.mjs --prompt, which runs this same way. */
async function whisperWithPrompt(asr, audio, prompt, max_new_tokens) {
  const { input_features } = await asr.processor(audio);
  const tok = asr.tokenizer, model = asr.model;
  const multilingual = !!(model.generation_config && model.generation_config.is_multilingual);
  const init = model._retrieve_init_tokens(model._prepare_generation_config(null, multilingual ? { language: 'en', task: 'transcribe' } : {}));
  const ids = [tok.convert_tokens_to_ids('<|startofprev|>'), ...tok.encode(' ' + prompt.trim(), { add_special_tokens: false }), ...init];
  const out = await model.generate({ inputs: input_features, decoder_input_ids: ids, max_new_tokens });
  return { text: tok.decode(Array.from(out.tolist()[0], Number).slice(ids.length), { skip_special_tokens: true }) };
}
let voiceLoader = loadVoiceEngine;           // (let: tests put in a stand-in)

export function voiceEnsure() {
  if (!voicePrefs.on) return Promise.reject(new Error('Voice is off'));
  if (voiceEngine) { voiceTouch(); return Promise.resolve(voiceEngine); }
  if (voiceLoading) return voiceLoading;
  const size = voicePrefs.size;
  voiceState = 'loading'; voiceError = ''; voiceProgress = { loaded: 0, total: 0 };
  voiceEmit();
  try { navigator.storage?.persist?.(); } catch (e) {}
  voiceLoading = voiceLoader(p => { voiceProgress = p; voiceEmit(); }, size)
    .then(engine => {
      voiceLoading = null;
      if (!voicePrefs.on) { engine.dispose(); throw new Error('Voice is off'); }
      if (voicePrefs.size !== size) { engine.dispose(); return voiceEnsure(); }   // the other size was chosen meanwhile
      voiceEngine = engine;
      voiceDevice = engine.device || '';
      voiceState = 'ready';
      if (voicePrefs.ready !== size) { voicePrefs.ready = size; voiceSavePrefs(); }
      voiceTouch();
      voiceEmit();
      return engine;
    })
    .catch(err => {
      voiceLoading = null;
      voiceState = voicePrefs.on ? 'error' : 'off';
      voiceError = (err && err.message) || String(err);
      voiceEmit();
      throw err;
    });
  return voiceLoading;
}
function voiceTouch() {
  clearTimeout(voiceIdleTimer);
  voiceIdleTimer = setTimeout(voiceUnload, isMobileLayout() ? Math.min(VOICE_IDLE_MS, 3 * 60 * 1000) : VOICE_IDLE_MS);
}
export async function voiceUnload() {
  clearTimeout(voiceIdleTimer);
  const e = voiceEngine;
  voiceEngine = null;
  if (voiceState === 'ready') voiceState = voicePrefs.on ? 'idle' : 'off';
  voiceEmit();
  if (e) await e.dispose();
}
export function voiceSetOn(on) {
  voicePrefs.on = !!on;
  voiceSavePrefs();
  if (!voicePrefs.on) { voiceUnload(); voiceState = 'off'; voiceError = ''; voiceEmit(); return; }
  if (voiceState === 'off' || voiceState === 'error') voiceState = 'idle';
  voiceEmit();
  voiceEnsure().catch(() => {});
}
export function voiceSetSize(size) {
  if (!VOICE_MODELS[size] || size === voicePrefs.size) return;
  voicePrefs.size = size;
  voiceSavePrefs();
  voiceUnload().then(() => { if (voicePrefs.on) voiceEnsure().catch(() => {}); });
}
/* Deletes the speech models from this device and turns voice off. keepEngine: the
 * local AI still uses Transformers.js and its runtime. */
export async function voiceRemoveDownload(keepEngine = false) {
  voicePrefs = { on: false, size: voicePrefs.size, ready: '' };
  voiceSavePrefs();
  await voiceUnload();
  voiceState = 'off'; voiceError = '';
  await aiCacheForget(Object.values(VOICE_MODELS).map(m => m.id), !keepEngine);
  voiceEmit();
}
/* Quiet speech brought up to a steady level (at most 20 times louder): speech
 * models hear a far-off or soft voice better that way. */
export function voiceLevel(audio) {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) { const v = Math.abs(audio[i]); if (v > peak) peak = v; }
  if (peak < 1e-4 || peak >= 0.5) return audio;
  const gain = Math.min(20, 0.9 / peak);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) out[i] = audio[i] * gain;
  return out;
}
/* What was said, written down ('' for nothing). vocab: { lists, timers, names } this
 * device knows, for a model that takes a prompt (assistvocab.js). */
export async function voiceTranscribe(audio, vocab = null) {
  const engine = await voiceEnsure();
  const text = await engine.transcribe(voiceLevel(audio), vocab ? voicePrompt(vocab) : '');
  voiceTouch();
  return text;
}

/* ── the microphone ── */
const WORKLET = `class FocusVoice extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) { this.buf.push(ch.slice(0)); this.n += ch.length; }
    if (this.n >= 2048) {
      const out = new Float32Array(this.n); let o = 0;
      for (const b of this.buf) { out.set(b, o); o += b.length; }
      this.port.postMessage(out, [out.buffer]);
      this.buf = []; this.n = 0;
    }
    return true;
  }
}
registerProcessor('focus-voice', FocusVoice);`;

/* Sound from `rate` to 16 kHz, mono (the Web Audio way, with a plain fallback). */
export async function voiceResample(samples, rate) {
  if (rate === RATE) return samples;
  const length = Math.max(1, Math.round(samples.length * RATE / rate));
  try {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Offline(1, length, RATE);
    const buf = ctx.createBuffer(1, samples.length, rate);
    buf.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start();
    const out = await ctx.startRendering();
    return out.getChannelData(0).slice(0);
  } catch (e) {
    const out = new Float32Array(length);
    const step = samples.length / length;
    for (let i = 0; i < length; i++) {               // average each stretch: no aliasing to speak of for a voice
      const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step));
      let s = 0;
      for (let j = a; j < b && j < samples.length; j++) s += samples[j];
      out[i] = s / Math.max(1, Math.min(b, samples.length) - a);
    }
    return out;
  }
}
function rms(chunk) { let s = 0; for (let i = 0; i < chunk.length; i++) s += chunk[i] * chunk[i]; return Math.sqrt(s / Math.max(1, chunk.length)); }

/* Decides, stretch by stretch, whether you're speaking: louder than the room by
 * enough (3×), for long enough (0.12 s, nearly unbroken). The room is the quietest
 * part heard so far (a low percentile of the levels), not the first moments: start
 * talking the instant the microphone opens and your voice isn't taken for the room
 * (it was, until this: then nothing counted as speech and the words were dropped).
 * push(chunk) → { level, stop }; result(byHand) → { heard, from: the sample to keep
 * from, a third of a second before you started }. Pure, for the tests. */
export function voiceGate(rate) {
  const levels = [];
  let total = 0, loudRun = 0, quietFor = 0, heard = false, speechAt = 0, peak = 0;
  const room = () => {
    const xs = levels.filter(x => x > 1e-5);      // (a stream's first frames can be exact zeros)
    if (xs.length < 3) return 0.004;
    xs.sort((a, b) => a - b);
    return Math.max(0.002, xs[Math.floor((xs.length - 1) * 0.15)]);
  };
  return {
    push(chunk) {
      const level = rms(chunk), secs = chunk.length / rate;
      levels.push(level);
      total += chunk.length;
      if (level > peak) peak = level;
      if (level > Math.max(0.01, room() * 3)) {
        loudRun += secs; quietFor = 0;
        if (!heard && loudRun > 0.12) { heard = true; speechAt = Math.max(0, total - Math.round((loudRun + 0.35) * rate)); }
      } else {
        loudRun = Math.max(0, loudRun - secs);         // a short dip between sounds doesn't start over
        if (heard) quietFor += secs;
      }
      const elapsed = total / rate;
      return { level, stop: (heard && quietFor > 1.3) || elapsed > 20 || (!heard && elapsed > 7) };
    },
    get heard() { return heard; },
    /* Stopped by hand with plain sound in it, but none counted as speech: it goes to
     * the model anyway (it writes nothing for a noise), rather than being dropped. */
    result(byHand = false) {
      const sound = byHand && peak > Math.max(0.02, room() * 4);
      return { heard: heard || sound, from: heard ? speechAt : 0 };
    },
  };
}

/* Records until stop() (or a stretch of quiet after you've spoken, or 20 s), then
 * `done` gives the speech at 16 kHz: { audio: Float32Array, heard: speech was
 * heard }. cancel() throws it away. onStart() once sound is really coming in (the
 * button says "Listening" only then: words said before it would be lost);
 * onLevel(0–1) follows the voice for the button. */
export function recordFromMic({ onLevel, onSpeech, onStart } = {}) {
  let stopNow = null, canceled = false, byHand = false;
  const ctl = { stop() { byHand = true; if (stopNow) stopNow(); else ctl.stopped = true; }, cancel() { canceled = true; ctl.stop(); }, stopped: false };
  ctl.done = (async () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();                            // (made at once, while the press still counts as one: Safari)
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { try { await ctx.close(); } catch (x) {} throw e; }
    const chunks = [];
    const gate = voiceGate(ctx.sampleRate);
    let total = 0, live = false;
    const finish = new Promise(res => { stopNow = res; });
    if (ctl.stopped) stopNow();
    const take = chunk => {
      chunks.push(chunk);
      total += chunk.length;
      const wasHeard = gate.heard;
      const { level, stop } = gate.push(chunk);
      if (!live && (level > 1e-6 || total >= ctx.sampleRate * 0.25)) { live = true; if (onStart) onStart(); }
      if (!wasHeard && gate.heard && onSpeech) onSpeech();
      if (onLevel) onLevel(Math.min(1, level / 0.12));
      if (stop) stopNow();
    };
    const src = ctx.createMediaStreamSource(stream);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);
    let node = null, url = null;
    try {
      url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      node = new AudioWorkletNode(ctx, 'focus-voice');
      node.port.onmessage = e => take(e.data);
    } catch (e) {                                  // no AudioWorklet here: the older way
      node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = e => take(e.inputBuffer.getChannelData(0).slice(0));
    }
    src.connect(node);
    node.connect(sink);
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
    await finish;
    stream.getTracks().forEach(t => t.stop());
    try { src.disconnect(); node.disconnect(); } catch (e) {}
    const rate = ctx.sampleRate;
    try { await ctx.close(); } catch (e) {}
    if (url) URL.revokeObjectURL(url);
    if (onLevel) onLevel(0);
    if (canceled) return { audio: new Float32Array(0), heard: false, canceled: true };
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    const { heard, from } = gate.result(byHand);     // from just before you started speaking
    const speech = await voiceResample(all.subarray(from), rate);
    const padded = new Float32Array(Math.max(RATE, speech.length + Math.round(RATE * 0.3)));   // a little quiet after the last word
    padded.set(speech);
    return { audio: padded, heard };
  })();
  return ctl;
}
let voiceRecorder = recordFromMic;           // (let: tests put in a stand-in)
/* Starts recording: the controller ({ stop, cancel, done }). */
export function voiceRecord(opts) { return voiceRecorder(opts); }
