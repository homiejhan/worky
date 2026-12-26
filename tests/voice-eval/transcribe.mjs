/* Runs one speech model over every clip, the way js/assistvoice.js does: 16 kHz
 * mono, 0.3 s of quiet after (at least 1 s), the level raise (voiceLevel) unless
 * --no-level, then pipeline(...)(audio, options) for the seq2seq models, with the app's
 * max_new_tokens rule for that model (VOICE_MODELS). --prefetch downloads and loads only,
 * so a later run's load time is from the disk cache.
 *   NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt \
 *     node transcribe.mjs <model key> <clips dir> <out dir> [--no-level] [--only=cond,cond] [--voices=v,v] [--prefetch]
 *       [--prompt=lists|names --vocab=<file> [--prompt-title]] [--manual] [--repo=<hf repo> --dtype=<json> --name=<key>]
 * The clips dir holds manifest.json ([{ id, voice, cond, ref, file }]) and each
 * clip as raw little-endian Float32 at 16 kHz. Writes <out>/<key>[+prompt-…][-nolevel].json.
 *
 * --prompt: Whisper only. Gives the model a vocabulary prompt built by the app's own
 *   js/assistvocab.js voicePrompt() from --vocab (a JSON file with lists, timers and
 *   names, or a v2 commands file with "vocab"): "lists" = list and timer names, "names" =
 *   those plus people's names. Decodes the way the app does it: <|startofprev|> + prompt
 *   + the model's start tokens as decoder_input_ids, then only the new tokens are read.
 *   List and timer names go in lowercase as the app sends them; --prompt-title sends
 *   them in Title Case instead (the first prompt measured, kept for comparing).
 * --manual: that same path with no prompt (to check it matches the pipeline).
 * --repo/--dtype/--name: try a model that isn't in MODELS (lite-whisper, cohere_asr, …). */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { env, pipeline } from '@huggingface/transformers';
import { appPad, ROOT, voiceLevel } from './common.mjs';

/* Generate options per clip, as VOICE_MODELS: Fast (moonshine) is the default; Accurate (whisper-small.en) has its own */
const FAST_OPTS = secs => ({ max_new_tokens: Math.max(16, Math.ceil(secs * 8) + 8) });
function ACCURATE_OPTS(secs) { return { max_new_tokens: Math.min(96, Math.max(24, Math.ceil(secs * 6) + 12)) }; }

export const MODELS = {
  'moonshine-base-wasm':   { repo: 'onnx-community/moonshine-base-ONNX', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, seq2seq: true },
  'moonshine-base-webgpu': { repo: 'onnx-community/moonshine-base-ONNX', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, seq2seq: true },
  'moonshine-tiny':        { repo: 'onnx-community/moonshine-tiny-ONNX', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, seq2seq: true },
  'whisper-tiny.en':       { repo: 'onnx-community/whisper-tiny.en', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, seq2seq: true },
  'whisper-base.en':       { repo: 'onnx-community/whisper-base.en', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, seq2seq: true },
  'whisper-base.en-q4':    { repo: 'onnx-community/whisper-base.en', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, seq2seq: true },
  'whisper-small.en':      { repo: 'onnx-community/whisper-small.en', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, seq2seq: true },
  'whisper-small.en-q8':   { repo: 'onnx-community/whisper-small.en', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, seq2seq: true },
  'distil-small.en':       { repo: 'onnx-community/distil-small.en', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, seq2seq: true },
  'parakeet-ctc-0.6b':     { repo: 'onnx-community/parakeet-ctc-0.6b-ONNX', dtype: 'q8', seq2seq: false },
  // The app's Accurate model exactly as js/assistvoice.js VOICE_MODELS.accurate runs it: its WebGPU and WASM dtypes, its generate options
  'whisper-small.en-app-webgpu': { repo: 'onnx-community/whisper-small.en', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, seq2seq: true, options: ACCURATE_OPTS },
  'whisper-small.en-app-wasm':   { repo: 'onnx-community/whisper-small.en', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, seq2seq: true, options: ACCURATE_OPTS },
  /* parakeet-ctc-0.6b decoded properly: Transformers.js 4.3.2's pipeline hands the
   * frame-by-frame argmax to tokenizer.decode without merging repeated frames, so
   * its words come out stuttered ("breadad"). This merges repeats, drops blanks. */
  'parakeet-ctc-0.6b-ctcfix': { repo: 'onnx-community/parakeet-ctc-0.6b-ONNX', dtype: 'q8', seq2seq: false, ctcFix: true },
};

function dirBytes(d) {
  let n = 0;
  if (!fs.existsSync(d)) return 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    n += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return n;
}

/* Greedy CTC: the best token per frame, repeats merged, then the blank removed. */
async function ctcGreedy(asr, audio) {
  const inputs = await asr.processor(audio);
  const { logits } = await asr.model(inputs);
  const [, frames, vocab] = logits.dims;
  const data = logits.data;
  const blank = asr.model.config.pad_token_id ?? vocab - 1;
  const ids = [];
  let prev = -1;
  for (let t = 0; t < frames; t++) {
    let best = 0, bv = -Infinity;
    for (let v = 0; v < vocab; v++) { const x = data[t * vocab + v]; if (x > bv) { bv = x; best = v; } }
    if (best !== prev && best !== blank) ids.push(best);
    prev = best;
  }
  return { text: asr.tokenizer.decode(ids, { skip_special_tokens: true }).trim() };
}

/* Whisper with a prompt, as js/assistvoice.js runs it: the start tokens the model would
 * use anyway, after <|startofprev|> and the prompt; only the tokens after them are read. */
export async function whisperWithPrompt(asr, audio, prompt, max_new_tokens) {
  const { input_features } = await asr.processor(audio);
  const tok = asr.tokenizer, model = asr.model;
  const multilingual = !!(model.generation_config && model.generation_config.is_multilingual);
  const init = model._retrieve_init_tokens(model._prepare_generation_config(null, multilingual ? { language: 'en', task: 'transcribe' } : {}));
  const ids = prompt
    ? [tok.convert_tokens_to_ids('<|startofprev|>'), ...tok.encode(' ' + prompt.trim(), { add_special_tokens: false }), ...init]
    : init;
  const out = await model.generate({ inputs: input_features, decoder_input_ids: ids, max_new_tokens });
  const seq = Array.from(out.tolist()[0], Number).slice(ids.length);
  return { text: tok.decode(seq, { skip_special_tokens: true }).trim(), promptTokens: ids.length - init.length };
}

async function main() {
  const [key0, clipsDir, outDir, ...flags] = process.argv.slice(2);
  const flag = name => { const f = flags.find(x => x.startsWith(`--${name}=`)); return f ? f.slice(name.length + 3) : ''; };
  const custom = flag('repo') ? { repo: flag('repo'), dtype: flag('dtype') ? JSON.parse(flag('dtype')) : 'q8', seq2seq: true } : null;
  const spec = custom || MODELS[key0];
  if (!spec) throw new Error('unknown model ' + key0);
  const promptKind = flag('prompt');                 // '' · lists · names
  const manual = promptKind !== '' || flags.includes('--manual');
  let prompt = '';
  if (promptKind) {
    const { voicePrompt } = await import(pathToFileURL(path.join(ROOT, 'js', 'assistvocab.js')).href);
    const v = JSON.parse(fs.readFileSync(flag('vocab'), 'utf8'));
    const vocab = v.vocab || v;
    prompt = voicePrompt({ lists: vocab.lists, timers: vocab.timers, names: promptKind === 'names' ? vocab.names : [] }, { title: flags.includes('--prompt-title') });
    if (!prompt) throw new Error('empty prompt from ' + flag('vocab'));
  }
  const key = (flag('name') || key0) + (promptKind ? `+prompt-${promptKind}${flags.includes('--prompt-title') ? '-title' : ''}` : manual ? '+manual' : '');
  const level = !flags.includes('--no-level');
  const only = (flags.find(f => f.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
  const voices = (flags.find(f => f.startsWith('--voices=')) || '').slice(9).split(',').filter(Boolean);   // a subset for slow configs
  const prefetch = flags.includes('--prefetch');     // download and load only, no clips
  const cacheRoot = process.env.EVAL_CACHE || path.join(outDir, '..', 'hf-cache');
  env.cacheDir = path.join(cacheRoot, flag('name') || key0);   // one cache per model config: its size is what this config downloads
  env.allowLocalModels = false;
  const out = { key, repo: spec.repo, dtype: spec.dtype, level, ...(prompt ? { prompt } : {}), ...(manual ? { decode: 'manual (as the app)' } : {}), ...(voices.length ? { voices } : {}), device: 'cpu (onnxruntime-node)', clips: {} };
  const t0 = Date.now();
  let asr;
  try {
    asr = await pipeline('automatic-speech-recognition', spec.repo, { dtype: spec.dtype, device: 'cpu' });
    await asr(new Float32Array(16000), spec.seq2seq ? (spec.options || FAST_OPTS)(1) : {});   // warm-up, as the app does
  } catch (e) {
    out.loadError = String(e && e.stack || e);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${key}${level ? '' : '-nolevel'}.json`), JSON.stringify(out, null, 1));
    console.error('LOAD ERROR', key, out.loadError);
    process.exit(1);
  }
  out.loadSecs = (Date.now() - t0) / 1000;
  out.cacheBytes = dirBytes(env.cacheDir);
  out.cacheFiles = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.cacheFiles.push([path.relative(env.cacheDir, p), fs.statSync(p).size]); } })(env.cacheDir);
  const manifest = prefetch ? [] : JSON.parse(fs.readFileSync(path.join(clipsDir, 'manifest.json'), 'utf8'));
  let i = 0;
  for (const c of manifest) {
    if (prefetch) break;
    if (only.length && !only.includes(c.cond)) continue;
    if (voices.length && c.cond !== 'librispeech' && !voices.includes(c.voice)) continue;
    const buf = fs.readFileSync(path.join(clipsDir, c.file));
    let audio = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4).slice();
    audio = appPad(audio);
    if (level) audio = voiceLevel(audio);
    const secs = audio.length / 16000;
    const t = process.hrtime.bigint();
    let text = '', err;
    try {
      const r = spec.ctcFix ? await ctcGreedy(asr, audio)
        : manual ? await whisperWithPrompt(asr, audio, prompt, (spec.options || FAST_OPTS)(secs).max_new_tokens)
        : await asr(audio, spec.seq2seq ? (spec.options || FAST_OPTS)(secs) : {});
      text = String((r && r.text) || '').replace(/\s+/g, ' ').trim();
      if (r && r.promptTokens !== undefined) out.promptTokens = r.promptTokens;
    } catch (e) { err = String(e && e.message || e); }
    out.clips[c.id] = { text, secs: Number(process.hrtime.bigint() - t) / 1e9, audioSecs: secs, ...(err ? { error: err } : {}) };
    if (++i % 50 === 0) console.error(key, i, c.id, JSON.stringify(text));
  }
  fs.mkdirSync(outDir, { recursive: true });
  if (!prefetch) fs.writeFileSync(path.join(outDir, `${key}${level ? '' : '-nolevel'}.json`), JSON.stringify(out, null, 1));
  console.error('done', key, i, 'clips');
  await asr.dispose?.();
}
main().catch(e => { console.error(e); process.exit(1); });
