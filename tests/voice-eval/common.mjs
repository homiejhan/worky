/* Shared by the voice eval scripts: the parser context, the transcript cleaner
 * (js/assistheard.js; the stand-in below only if that file is missing), word
 * error rate, and the app's level raise (voiceLevel). */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = process.env.FOCUS_ROOT || path.resolve(HERE, '..', '..');   // (the scripts run from a scratch copy beside node_modules)

export const CTX = {
  now: new Date(2026, 11, 17, 15, 40),
  lists: [{ title: 'Groceries' }, { title: 'Errands' }, { title: 'Deadlines' }, { title: 'Morning', daily: true }],
  timers: ['Productivity Timer', 'Study', 'Work'],
};

const ONES = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/* Number words to digits: "one hundred twenty" → 120, "forty five" → 45,
 * "nine fifteen" → "9 15" (two numbers). "a"/"an" are left alone. */
export function wordsToDigits(text) {
  const toks = String(text).split(/\s+/);
  const out = [];
  const low = i => (toks[i] || '').toLowerCase().replace(/[^a-z]/g, '');
  const trail = i => (toks[i] || '').replace(/^[a-zA-Z]+/, '');      // punctuation after the word
  const one = k => k in ONES && ONES[k] >= 1 && ONES[k] <= 9;
  let i = 0;
  while (i < toks.length) {
    let j = i, cur = 0, got = false;
    const pure = n => /^[a-zA-Z]+$/.test(toks[n] || '');         // no punctuation inside a run
    if (one(low(j)) && low(j + 1) === 'hundred' && pure(j)) { cur = ONES[low(j)] * 100; j += 2; got = true; if (low(j) === 'and' && (low(j + 1) in TENS || low(j + 1) in ONES)) j++; }
    if (low(j) in TENS && (j === i || pure(j - 1))) {
      cur += TENS[low(j)]; j++; got = true;
      if (one(low(j)) && pure(j - 1)) { cur += ONES[low(j)]; j++; }
    } else if (low(j) in ONES && low(j) !== 'zero' && low(j) !== 'oh' && (j === i || pure(j - 1))) { cur += ONES[low(j)]; j++; got = true; }
    if (!got || !(/^[a-zA-Z]+[^a-zA-Z]*$/.test(toks[j - 1]))) { out.push(toks[i]); i++; continue; }
    out.push(String(cur) + trail(j - 1));
    i = j;
  }
  return out.join(' ');
}

/* Stand-in for js/assistheard.js heardClean(), which is not in the repository at
 * the time of this eval: number words to digits, money, times, "a.m."/"p.m.". */
export function standInHeardClean(t) {
  let s = String(t || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/\b([ap])\.\s?m\.?/gi, (m, a) => a.toLowerCase() + 'm');
  s = s.replace(/[.!]+$/, '').replace(/\.(\s|$)/g, '$1');
  s = wordsToDigits(s);
  // times: "at 9 15", "3 30", "from 4 to 5" stay; "9 15" → "9:15" after at/from/to or before am/pm
  s = s.replace(/\b(\d{1,2})\s(15|30|45|00|05|10|20|25|35|40|50|55)\b(?!\s*(dollars?|bucks|minutes?|mins?|hours?))/g, '$1:$2');
  s = s.replace(/\b(\d{1,2})\.(\d{2})\b(?=\s*(am|pm)?\b)/gi, (m, h, mm) => `${h}:${mm}`);
  s = s.replace(/\b(\d{1,2}(?::\d{2})?)\s(am|pm)\b/gi, '$1$2');
  // money: "12 dollars" → "$12"; "$12 dollars" → "$12"
  s = s.replace(/\$?(\d+(?:\.\d{1,2})?)\s?dollars?\b/gi, '$$$1');
  s = s.replace(/(\d),(\d{3})\b/g, '$1$2');
  return s;
}

let heardCache;
export async function getHeardClean() {
  if (heardCache) return heardCache;
  const p = path.join(ROOT, 'js', 'assistheard.js');
  if (fs.existsSync(p)) {
    const m = await import(pathToFileURL(p).href);
    heardCache = { fn: m.heardClean, source: 'js/assistheard.js' };
  } else heardCache = { fn: standInHeardClean, source: 'tests/voice-eval/common.mjs standInHeardClean (js/assistheard.js not present)' };
  return heardCache;
}
export async function getQuickParse() {
  const m = await import(pathToFileURL(path.join(ROOT, 'js', 'assistparse.js')).href);
  return m.quickParse;
}

/* Normalized words for WER: lowercase, a.m./p.m. joined, number words as digits,
 * money/time punctuation split the same way on both sides, other punctuation gone. */
export function normWords(t) {
  let s = String(t || '').toLowerCase();
  s = s.replace(/\b([ap])\.\s?m\.?/g, '$1m');
  s = s.replace(/[\u2018\u2019]/g, "'");
  s = wordsToDigits(s);
  s = s.replace(/\$(\d+(?:\.\d+)?)/g, '$1 dollars');
  s = s.replace(/(\d),(\d{3})/g, '$1$2');
  s = s.replace(/(\d{1,2}):00\b/g, '$1');
  s = s.replace(/(\d{1,2})[:.](\d{2})\b/g, '$1 $2');
  s = s.replace(/(\d)(am|pm)\b/g, '$1 $2');
  s = s.replace(/\bbucks\b/g, 'dollars');
  s = s.replace(/\bto-(day|morrow|night)\b/g, 'to$1');     // Moonshine's old spelling "to-morrow": the right word
  s = s.replace(/\bstand-up\b/g, 'standup').replace(/\bo'clock\b/g, '');
  s = s.replace(/-/g, ' ');
  s = s.replace(/[^a-z0-9' ]+/g, ' ').replace(/'/g, '');
  // "9 15" both sides already; split single digits joined to numbers consistently
  return s.split(/\s+/).filter(Boolean);
}
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/* The app's level raise, as js/assistvoice.js voiceLevel() (c5ab259): a peak
 * under 0.5 is raised toward 0.9, at most 20 times louder. (Copied, not imported:
 * assistvoice.js imports browser-only modules.) */
export function voiceLevel(audio) {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) { const v = Math.abs(audio[i]); if (v > peak) peak = v; }
  if (peak < 1e-4 || peak >= 0.5) return audio;
  const gain = Math.min(20, 0.9 / peak);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) out[i] = audio[i] * gain;
  return out;
}
/* What the app does before the model: 0.3 s of quiet after, at least 1 s. */
export function appPad(audio, rate = 16000) {
  const out = new Float32Array(Math.max(rate, audio.length + Math.round(rate * 0.3)));
  out.set(audio);
  return out;
}
