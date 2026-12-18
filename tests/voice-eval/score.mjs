/* Scores the transcripts: WER per model and condition (normalized words), command
 * accuracy (quickParse(heardClean(transcript), CTX) JSON-equal to quickParse(typed
 * reference, CTX)), speed, size, common mistakes. Writes results.json and a
 * summary.json the report is written from.
 *   node score.mjs <clips dir> <transcripts dir> <out dir> */
import fs from 'fs';
import path from 'path';
import { CTX, editDistance, getHeardClean, getQuickParse, normWords } from './common.mjs';

const [clipsDir, trDir, outDir] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(path.join(clipsDir, 'manifest.json'), 'utf8'));
const qp = await getQuickParse();
const hc = await getHeardClean();
const runs = fs.readdirSync(trDir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(trDir, f), 'utf8')));
const runKey = r => r.key + (r.level ? '' : ' (no level raise)');

const want = {};
for (const c of manifest) if (c.typed) { const p = qp(c.typed, CTX); want[c.id] = JSON.stringify(p && p.actions); }
const got = text => { try { const p = qp(hc.fn(text), CTX); return JSON.stringify(p && p.actions); } catch (e) { return 'ERR ' + e.message; } };
/* What two small cleaner fixes would give (not in the app): a time written with a
 * dot ("3.30", "9.15 a.m.") read as 3:30, and letter case ignored when comparing
 * (sentence-case models capitalize task names). */
const dotTime = t => String(t).replace(/\b(\d{1,2})\.(\d{2})\b(?!\s*(?:dollars?|bucks))/gi, (m, h, mm) => (Number(h) <= 12 && Number(mm) < 60 ? `${h}:${mm}` : m));
const gotFixed = text => { try { const p = qp(hc.fn(dotTime(text)), CTX); return JSON.stringify(p && p.actions); } catch (e) { return 'ERR'; } };
const gotRaw = text => { const p = qp(text, CTX); return JSON.stringify(p && p.actions); };

const summary = { heardClean: hc.source, ctx: { ...CTX, now: String(CTX.now) }, runs: [] };
const results = manifest.map(c => ({ id: c.id, voice: c.voice, condition: c.cond, reference: c.say, typed: c.typed, models: {} }));
const byId = Object.fromEntries(results.map(r => [r.id, r]));

for (const r of runs) {
  const s = { run: runKey(r), key: r.key, level: r.level, repo: r.repo, dtype: r.dtype, loadError: r.loadError, loadSecs: r.loadSecs,
    cacheBytes: r.cacheBytes, onnxFiles: (r.cacheFiles || []).filter(([f]) => /\.onnx/.test(f)), conds: {}, mistakes: [] };
  if (!r.loadError) {
    const agg = {};
    for (const c of manifest) {
      const t = r.clips[c.id];
      if (!t) continue;
      byId[c.id].models[runKey(r)] = { text: t.text, secs: Math.round(t.secs * 1000) / 1000, ...(t.error ? { error: t.error } : {}) };
      const a = (agg[c.cond] ||= { n: 0, errs: 0, words: 0, cmdN: 0, cmdOk: 0, cmdOkCI: 0, cmdOkRaw: 0, cmdOkFix: 0, exact: 0, secs: 0, audio: 0 });
      const ref = normWords(c.say), hyp = normWords(t.text);
      a.n++; a.errs += editDistance(ref, hyp); a.words += ref.length; a.secs += t.secs; a.audio += t.audioSecs;
      if (ref.join(' ') === hyp.join(' ')) a.exact++;
      if (c.typed) {
        const g = got(t.text);
        a.cmdN++;
        if (g === want[c.id]) a.cmdOk++;
        if (g.toLowerCase() === want[c.id].toLowerCase()) a.cmdOkCI++;
        if (gotRaw(t.text) === want[c.id]) a.cmdOkRaw++;
        if (gotFixed(t.text).toLowerCase() === want[c.id].toLowerCase()) a.cmdOkFix++;
        if (g !== want[c.id] && c.cond !== 'librispeech') s.mistakes.push({ id: c.id, cond: c.cond, ref: c.say, heard: t.text, cleaned: hc.fn(t.text), want: want[c.id], got: g });
      }
    }
    for (const [cond, a] of Object.entries(agg)) {
      s.conds[cond] = { clips: a.n, wer: a.errs / a.words, exact: a.exact / a.n, secsPerClip: a.secs / a.n, rtf: a.secs / a.audio,
        ...(a.cmdN ? { cmdAcc: a.cmdOk / a.cmdN, cmdAccIgnoringCase: a.cmdOkCI / a.cmdN, cmdAccNoClean: a.cmdOkRaw / a.cmdN, cmdAccWithFixes: a.cmdOkFix / a.cmdN, cmdN: a.cmdN, cmdOk: a.cmdOk } : {}) };
    }
    const all = Object.entries(agg).filter(([k]) => k !== 'librispeech').map(([, a]) => a);
    const tot = all.reduce((x, a) => ({ errs: x.errs + a.errs, words: x.words + a.words, ok: x.ok + a.cmdOk, fix: x.fix + a.cmdOkFix, n: x.n + a.cmdN, secs: x.secs + a.secs, clips: x.clips + a.n }), { errs: 0, words: 0, ok: 0, fix: 0, n: 0, secs: 0, clips: 0 });
    s.commands = { wer: tot.errs / tot.words, cmdAcc: tot.ok / tot.n, cmdAccWithFixes: tot.fix / tot.n, secsPerClip: tot.secs / tot.clips, clips: tot.clips };
  }
  summary.runs.push(s);
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({
  about: 'Per clip: the reference (what the TTS voice said), the typed form its command is checked against, and each model run\'s transcript and seconds. Audio is not kept in the repo; make_clips.py rebuilds it.',
  heardClean: hc.source, clips: results }, null, 1));
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 1));
for (const s of summary.runs) {
  if (s.loadError) { console.log(s.run, 'LOAD ERROR', s.loadError.split('\n')[0]); continue; }
  console.log(s.run.padEnd(36), (s.cacheBytes / 1e6).toFixed(0).padStart(5) + 'MB', Object.entries(s.conds).map(([k, v]) => `${k}: wer ${(v.wer * 100).toFixed(1)}% cmd ${v.cmdAcc !== undefined ? (v.cmdAcc * 100).toFixed(1) + '%' : '-'} ${v.secsPerClip.toFixed(2)}s`).join(' | '));
}
