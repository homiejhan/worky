/* Builds the eval clips with Kokoro-82M (kokoro-js, onnx-community/Kokoro-82M-v1.0-ONNX, q8):
 * each command in commands.json spoken by 3 of 4 voices (US/UK, female/male; the
 * one left out rotates), resampled 24 kHz -> 16 kHz, a quarter second of quiet
 * before the words (as the recorder keeps), in three conditions:
 *   clean · noisy (white + brown noise at 15 dB SNR against the speech RMS) ·
 *   quiet (scaled to -30 dBFS peak).
 * Writes raw little-endian Float32 clips and manifest.json to the output dir.
 *   node make_clips.mjs <commands.json> <out dir>      (run beside node_modules/kokoro-js) */
import fs from 'fs';
import path from 'path';
import { KokoroTTS } from 'kokoro-js';

const [cmdsPath, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const cmds = JSON.parse(fs.readFileSync(cmdsPath, 'utf8'));
const VOICES = ['af_heart', 'am_michael', 'bf_emma', 'bm_george'];   // US F, US M, UK F, UK M

let seed = 20261217;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

/* 24 kHz -> 16 kHz: up 2, low-pass at 7.6 kHz (windowed sinc), down 3. */
const TAPS = (() => {
  const N = 97, fc = 7600 / 48000, h = [];
  for (let i = 0; i < N; i++) {
    const n = i - (N - 1) / 2;
    const s = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    h.push(s * (0.42 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (N - 1))) * 2);
  }
  return h;
})();
function resample24to16(x) {
  const up = x.length * 2, outLen = Math.floor(up / 3), y = new Float32Array(outLen), H = (TAPS.length - 1) / 2;
  for (let k = 0; k < outLen; k++) {
    const c = k * 3; let s = 0;
    for (let t = 0; t < TAPS.length; t++) { const j = c - H + t; if (j >= 0 && j < up && j % 2 === 0) s += TAPS[t] * x[j / 2]; }
    y[k] = s;
  }
  return y;
}
function conditions(a) {
  let peak = 0; for (const v of a) peak = Math.max(peak, Math.abs(v));
  let ss = 0, n = 0; for (const v of a) if (Math.abs(v) > 0.02 * peak) { ss += v * v; n++; }
  const sigRms = Math.sqrt(ss / n);
  const clean = new Float32Array(4000 + a.length); clean.set(a, 4000);
  const w = Float64Array.from({ length: clean.length }, gauss);
  const b = new Float64Array(clean.length); let acc = 0;
  for (let i = 0; i < b.length; i++) { acc = acc * 0.995 + w[i]; b[i] = acc; }      // brown-ish rumble, leaky so it stays centred
  const sd = x => { let m = 0, q = 0; for (const v of x) { m += v; q += v * v; } m /= x.length; return Math.sqrt(q / x.length - m * m); };
  const bs = sd(b), noise = Float64Array.from(w, (v, i) => 0.5 * v + b[i] / bs), ns = sd(noise);
  const g = sigRms / 10 ** (15 / 20) / ns;
  const noisy = Float32Array.from(clean, (v, i) => v + noise[i] * g);
  const q = 10 ** (-30 / 20) / peak;
  const quiet = Float32Array.from(clean, v => v * q);
  return { clean, noisy, quiet };
}

const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
const manifest = [];
for (let i = 0; i < cmds.length; i++) {
  const [say, typed] = cmds[i];
  for (const v of VOICES.filter((x, j) => j !== i % 4)) {
    const r = await tts.generate(say, { voice: v });
    if (r.sampling_rate !== 24000) throw new Error('rate ' + r.sampling_rate);
    const a = resample24to16(r.audio);
    for (const [cond, x] of Object.entries(conditions(a))) {
      const id = `c${String(i).padStart(2, '0')}-${v}-${cond}`;
      fs.writeFileSync(path.join(out, id + '.f32'), Buffer.from(x.buffer));
      manifest.push({ id, cmd: i, voice: v, cond, say, typed, file: id + '.f32', secs: Math.round(x.length / 16) / 1000 });
    }
  }
  console.error(i, say);
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest));
console.error('clips', manifest.length);
