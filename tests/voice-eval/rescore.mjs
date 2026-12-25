/* Re-scores saved transcripts with the app's cleaner and quick commands as they are
 * now: no model runs, nothing downloads, a second or two. Run it after changing
 * js/assistheard.js or js/assistparse.js. Two runs are saved: results.json (Python
 * Kokoro clips, REPORT.md) and results-kokoro-js.json (kokoro-js clips,
 * REPORT-kokoro-js.md). The same 81 commands, different audio.
 *
 *   node tests/voice-eval/rescore.mjs                                   # results.json, every model
 *   node tests/voice-eval/rescore.mjs results-kokoro-js.json            # the other run
 *   node tests/voice-eval/rescore.mjs results.json moonshine-base-wasm  # …and that model's misses
 *   node tests/voice-eval/rescore.mjs v2/results.json --split=test      # v2: its own lists and timers, one half
 *   FOCUS_ROOT=<another checkout> node …/rescore.mjs                    # another copy of the app's js/
 *
 * Command accuracy three ways, per model (729 command clips each):
 *   strict      the actions JSON-equal to the typed form's (score.mjs's column);
 *   case-blind  the same with letter case ignored;
 *   as the app  case ignored, and a task name counts when the app would find the
 *               right task with it (bestMatch, as js/assistdo.js finds one, among the
 *               task names the commands use: "Check off CoolPrayer" finds "call Priya"). */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { CTX, HERE, ROOT } from './common.mjs';

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const file = args.find(a => a.endsWith('.json')) || 'results.json';
const show = args.find(a => !a.endsWith('.json'));
const split = (process.argv.find(a => a.startsWith('--split=')) || '').slice(8);   // v2: dev · test
const P = await import(pathToFileURL(path.join(ROOT, 'js', 'assistparse.js')).href);
const H = await import(pathToFileURL(path.join(ROOT, 'js', 'assistheard.js')).href);
const R = JSON.parse(fs.readFileSync(path.resolve(HERE, file), 'utf8'));
const ctx = R.ctx ? (() => {                       // v2 results carry their own lists and timers
  const [y, mo, d, h, mi] = R.ctx.now.match(/\d+/g).map(Number);
  return { ...R.ctx, now: new Date(y, mo - 1, d, h, mi) };
})() : CTX;

const textOf = r => (Array.isArray(r) ? r[0] : r && r.text) || '';   // [transcript, cleaned, right, secs] or { text, secs }
const parse = t => { try { const p = P.quickParse(t, ctx); return p ? p.actions : null; } catch (e) { return `ERR ${e.message}`; } };
const known = [...new Set(R.clips.filter(c => c.typed).flatMap(c => parse(c.typed) || []).filter(a => a && a.task).map(a => a.task))];
const asApp = acts => JSON.stringify(Array.isArray(acts)
  ? acts.map(a => (a.task ? { ...a, task: (P.bestMatch(a.task, known, x => x) || { item: a.task }).item } : a))
  : acts).toLowerCase();

const stats = {}, misses = {};
for (const c of R.clips) {
  if (!c.typed || (split && c.split !== split)) continue;  // (LibriSpeech and no-speech clips aren't commands)
  const wantActs = parse(c.typed), want = JSON.stringify(wantActs);
  for (const [m, r] of Object.entries(c.models)) {
    if (/no level|parakeet-ctc-0\.6b$/.test(m)) continue; // (the level check and the broken decode)
    const gotActs = parse(H.heardClean(textOf(r))), got = JSON.stringify(gotActs);
    const s = stats[m] = stats[m] || { n: 0, strict: 0, caseBlind: 0, asApp: 0 };
    s.n++;
    if (got === want) s.strict++;
    if (got.toLowerCase() === want.toLowerCase()) s.caseBlind++;
    if (asApp(gotActs) === asApp(wantActs)) s.asApp++;
    else if (m === show) (misses[c.typed] = misses[c.typed] || []).push(`${JSON.stringify(textOf(r))} → ${got}`);
  }
}
const pct = (a, n) => `${(100 * a / n).toFixed(1)}%`;
console.log('| Model config | Strict | Case ignored | As the app | Clips |\n|---|---|---|---|---|');
for (const [m, s] of Object.entries(stats).sort((a, b) => b[1].asApp - a[1].asApp)) {
  console.log(`| ${m} | ${pct(s.strict, s.n)} | ${pct(s.caseBlind, s.n)} | ${pct(s.asApp, s.n)} | ${s.n} |`);
}
for (const [typed, v] of Object.entries(misses)) {
  console.log(`\n${typed}  [${v.length} of 9]`);
  [...new Set(v)].slice(0, 3).forEach(x => console.log(`    ${x}`));
}
