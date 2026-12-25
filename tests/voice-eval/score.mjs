/* Scores the transcripts: WER per model and condition (normalized words), command
 * accuracy (quickParse(heardClean(transcript), CTX) JSON-equal to quickParse(typed
 * reference, CTX)), speed, size, common mistakes. Writes results.json and a
 * summary.json the report is written from.
 *   node score.mjs <clips dir> <transcripts dir> <out dir> [--ctx=<v2 commands.json>]
 * --ctx: the parser context from a v2 commands file (its "ctx"), instead of v1's CTX. */
import fs from 'fs';
import path from 'path';
import { CTX as CTX_V1, editDistance, getHeardClean, getQuickParse, normWords } from './common.mjs';

const [clipsDir, trDir, outDir] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const ctxFlag = (process.argv.find(a => a.startsWith('--ctx=')) || '').slice(6);
const CTX = ctxFlag ? (() => {
  const c = JSON.parse(fs.readFileSync(ctxFlag, 'utf8')).ctx;
  const [y, mo, d, h, mi] = c.now.match(/\d+/g).map(Number);
  return { ...c, now: new Date(y, mo - 1, d, h, mi) };
})() : CTX_V1;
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

const parseMisses = {};      // transcripts whose words were right (normalized) but whose command was wrong
const summary = { heardClean: hc.source, ctx: { ...CTX, now: String(CTX.now) }, runs: [] };
const results = manifest.map(c => ({ id: c.id, voice: c.voice, condition: c.cond, reference: c.say, typed: c.typed, ...(c.split ? { split: c.split } : {}), models: {} }));
const byId = Object.fromEntries(results.map(r => [r.id, r]));

for (const r of runs) {
  const s = { run: runKey(r), key: r.key, level: r.level, repo: r.repo, dtype: r.dtype, loadError: r.loadError, loadSecs: r.loadSecs,
    cacheBytes: r.cacheBytes, onnxFiles: (r.cacheFiles || []).filter(([f]) => /\.onnx/.test(f)), conds: {}, mistakes: [] };
  if (!r.loadError) {
    const agg = {}, byVoice = {};
    s.voices = r.voices || 'all';
    for (const c of manifest) {
      const t = r.clips[c.id];
      if (!t) continue;
      byId[c.id].models[runKey(r)] = { text: t.text, secs: Math.round(t.secs * 1000) / 1000, ...(t.error ? { error: t.error } : {}) };
      const a = (agg[c.cond] ||= { n: 0, errs: 0, words: 0, cmdN: 0, cmdOk: 0, cmdOkCI: 0, cmdOkRaw: 0, cmdOkFix: 0, exact: 0, secs: 0, audio: 0 });
      const ref = normWords(c.say), hyp = normWords(t.text);
      const rowOut = byId[c.id].models[runKey(r)];
      if (c.typed) {
        const v = (byVoice[c.voice] ||= { n: 0, ok: 0, okCI: 0, errs: 0, words: 0 });
        const g = got(t.text);
        v.n++; v.errs += editDistance(ref, hyp); v.words += ref.length;
        if (g === want[c.id]) v.ok++;
        if (g.toLowerCase() === want[c.id].toLowerCase()) v.okCI++;
        rowOut.cleaned = hc.fn(t.text); rowOut.ok = g === want[c.id];
        if (g !== want[c.id] && ref.join(' ') === hyp.join(' ')) (parseMisses[t.text] ||= { heard: t.text, cleaned: hc.fn(t.text), ref: c.say, typed: c.typed, want: want[c.id], got: g, runs: new Set() }).runs.add(runKey(r));
      }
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
    /* clips with no words: how often the model wrote some anyway */
    const sil = manifest.filter(c => c.cond === 'silence' && r.clips[c.id]);
    if (sil.length) s.silence = { clips: sil.length, wroteWords: sil.filter(c => /[a-z0-9]/i.test(r.clips[c.id].text)).length,
      examples: sil.filter(c => /[a-z0-9]/i.test(r.clips[c.id].text)).slice(0, 8).map(c => [c.id, r.clips[c.id].text]) };
    if (r.prompt) { s.prompt = r.prompt; s.promptTokens = r.promptTokens; }
    for (const [cond, a] of Object.entries(agg)) {
      s.conds[cond] = { clips: a.n, wer: a.errs / a.words, exact: a.exact / a.n, secsPerClip: a.secs / a.n, rtf: a.secs / a.audio,
        ...(a.cmdN ? { cmdAcc: a.cmdOk / a.cmdN, cmdAccIgnoringCase: a.cmdOkCI / a.cmdN, cmdAccNoClean: a.cmdOkRaw / a.cmdN, cmdAccWithFixes: a.cmdOkFix / a.cmdN, cmdN: a.cmdN, cmdOk: a.cmdOk } : {}) };
    }
    const all = Object.entries(agg).filter(([k]) => k !== 'librispeech' && k !== 'silence').map(([, a]) => a);
    const tot = all.reduce((x, a) => ({ errs: x.errs + a.errs, words: x.words + a.words, ok: x.ok + a.cmdOk, okCI: x.okCI + a.cmdOkCI, okRaw: x.okRaw + a.cmdOkRaw, fix: x.fix + a.cmdOkFix, n: x.n + a.cmdN, secs: x.secs + a.secs, clips: x.clips + a.n }), { errs: 0, words: 0, ok: 0, okCI: 0, okRaw: 0, fix: 0, n: 0, secs: 0, clips: 0 });
    s.commands = { wer: tot.errs / tot.words, cmdAcc: tot.ok / tot.n, cmdAccIgnoringCase: tot.okCI / tot.n, cmdAccNoClean: tot.okRaw / tot.n, cmdAccWithFixes: tot.fix / tot.n, secsPerClip: tot.secs / tot.clips, clips: tot.clips };
    s.byVoice = Object.fromEntries(Object.entries(byVoice).map(([v, a]) => [v, { clips: a.n, wer: a.errs / a.words, cmdAcc: a.ok / a.n, cmdAccIgnoringCase: a.okCI / a.n, ok: a.ok, okCI: a.okCI, errs: a.errs, words: a.words }]));
    // the most common mistakes: reference -> transcript, counted
    const cnt = {};
    for (const m of s.mistakes) { const k = m.ref + '\u0000' + m.heard; (cnt[k] ||= { ref: m.ref, heard: m.heard, cleaned: m.cleaned, got: m.got, want: m.want, n: 0, conds: {} }).n++; cnt[k].conds[m.cond] = (cnt[k].conds[m.cond] || 0) + 1; }
    s.mistakeCount = s.mistakes.length;
    s.mistakes = Object.values(cnt).sort((a, b) => b.n - a.n).slice(0, 40);   // the 40 most common
  }
  summary.runs.push(s);
}
summary.heardRightParsedWrong = Object.values(parseMisses).map(m => ({ ...m, runs: [...m.runs] })).sort((a, b) => b.runs.length - a.runs.length);
fs.mkdirSync(outDir, { recursive: true });
// one line per clip (small enough to keep in the repo): models[run] = [transcript, cleaned, command right (1/0, null for LibriSpeech), seconds]
const compact = results.map(c => ({ ...c, models: Object.fromEntries(Object.entries(c.models).map(([k, m]) => [k, [m.text, m.cleaned ?? null, m.ok === undefined ? null : m.ok ? 1 : 0, m.secs]])) }));
fs.writeFileSync(path.join(outDir, 'results.json'), '{"about":' + JSON.stringify('Per clip: the reference (what the TTS voice said), the typed form its command is checked against, and for each model run [transcript, heardClean(transcript), command right 1/0 (null: LibriSpeech, no command), seconds on CPU]. Audio is not kept in the repo; make_clips.py rebuilds it.') +
  ',\n"heardClean":' + JSON.stringify(hc.source) + (ctxFlag ? ',\n"ctx":' + JSON.stringify(JSON.parse(fs.readFileSync(ctxFlag, 'utf8')).ctx) : '') + ',\n"clips":[\n' + compact.map(c => JSON.stringify(c)).join(',\n') + '\n]}\n');
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 1));
for (const s of summary.runs) {
  if (s.loadError) { console.log(s.run, 'LOAD ERROR', s.loadError.split('\n')[0]); continue; }
  console.log(s.run.padEnd(36), (s.cacheBytes / 1e6).toFixed(0).padStart(5) + 'MB', Object.entries(s.conds).map(([k, v]) => `${k}: wer ${(v.wer * 100).toFixed(1)}% cmd ${v.cmdAcc !== undefined ? (v.cmdAcc * 100).toFixed(1) + '%' : '-'} ${v.secsPerClip.toFixed(2)}s`).join(' | '));
}
