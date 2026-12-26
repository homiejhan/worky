/* assistparse.js — The assistant's quick commands: what a message asks, read
 * without a model. quickParse() turns "add milk to groceries", "dentist tuesday
 * 3 to 4" or "spent $12 on lunch" into the same actions the local AI returns
 * (assistdo.js carries them out), or null when it can't tell. The day, time,
 * amount and length readers are the model's too: it names a day ("friday") and
 * Focus works out which date that is. Pure functions: no DOM, no app state. */
import { calDateKey } from './util.js';

/* ───────────────────────── WORDS ───────────────────────── */
const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, few: 3 };
const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WD = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs?|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/* "on friday", "by the 21st", "due tomorrow": the little word goes with the day */
const LEAD = '(?:\\b(?:on|by|for|due|until|till|before)\\s+)?';
const NUM = '(\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|couple(?:\\s+of)?|few)';

function wordNum(s) {
  const k = String(s).toLowerCase().replace(/\s+of$/, '');
  return /^\d+$/.test(k) ? Number(k) : (NUM_WORDS[k] ?? NaN);
}
function addDaysTo(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function midnight(now) { const d = new Date(now); d.setHours(0, 0, 0, 0); return d; }
function weekdayIndex(word) { return WEEKDAY_NAMES.findIndex(n => n.startsWith(String(word).toLowerCase().slice(0, 3))); }
function monthIndex(word) { return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(String(word).toLowerCase().slice(0, 3)); }
/* A day and month without a year: this year's, or next year's once this year's is gone. */
function dayInYear(today, month, day, year) {
  if (!(month >= 0 && month < 12) || !(day >= 1 && day <= 31)) return null;
  if (year) {
    const y = Number(year) < 100 ? 2000 + Number(year) : Number(year);
    const d = new Date(y, month, day);
    return d.getMonth() === month ? d : null;
  }
  let d = new Date(today.getFullYear(), month, day);
  if (d.getMonth() !== month) return null;
  if (d < today) d = new Date(today.getFullYear() + 1, month, day);
  return d;
}

/* The ways a message names a day. Each finds its words anywhere in the text and
 * says which date they mean, counted from `now`'s day. */
const DAY_PATTERNS = [
  { re: new RegExp(`${LEAD}\\b(\\d{4})-(\\d{1,2})-(\\d{1,2})\\b`, 'i'),
    day: (m, t) => dayInYear(t, Number(m[2]) - 1, Number(m[3]), m[1]) },
  { re: new RegExp(`${LEAD}\\b(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{4}|\\d{2}))?\\b`, 'i'),
    day: (m, t) => dayInYear(t, Number(m[1]) - 1, Number(m[2]), m[3]) },
  { re: new RegExp(`${LEAD}\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'i'),
    day: (m, t) => dayInYear(t, monthIndex(m[1]), Number(m[2]), m[3]) },
  { re: new RegExp(`${LEAD}\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\b(?:,?\\s+(\\d{4}))?`, 'i'),
    day: (m, t) => dayInYear(t, monthIndex(m[2]), Number(m[1]), m[3]) },
  { re: new RegExp(`${LEAD}\\b(?:the\\s+)?day\\s+after\\s+(?:tomorrow|tmrw)\\b`, 'i'), day: (m, t) => addDaysTo(t, 2) },
  { re: new RegExp(`${LEAD}\\b(?:tomorrow|tmrw|tmr|tomorow|tommorow|tommorrow)\\b`, 'i'), day: (m, t) => addDaysTo(t, 1) },
  { re: new RegExp(`${LEAD}\\b(?:today|tonight|this\\s+(?:morning|afternoon|evening))\\b`, 'i'), day: (m, t) => t },
  { re: /\byesterday\b/i, day: (m, t) => addDaysTo(t, -1) },
  { re: new RegExp(`\\bin\\s+${NUM}\\s+(days?|weeks?)\\b`, 'i'),
    day: (m, t) => { const n = wordNum(m[1]); return Number.isFinite(n) ? addDaysTo(t, /^w/i.test(m[2]) ? n * 7 : n) : null; } },
  { re: new RegExp(`${LEAD}\\bnext\\s+week\\b`, 'i'), day: (m, t) => addDaysTo(t, ((8 - t.getDay()) % 7) || 7) },   // next Monday
  { re: new RegExp(`${LEAD}\\b(?:this\\s+)?weekend\\b`, 'i'), day: (m, t) => (t.getDay() === 0 ? t : addDaysTo(t, (6 - t.getDay()) % 7)) },
  { re: new RegExp(`${LEAD}\\b(?:(this|next|coming|this\\s+coming)\\s+)?${WD}\\b`, 'i'), weekday: true,
    day: (m, t) => {
      const wd = weekdayIndex(m[2]);
      if (wd < 0) return null;
      let ahead = (wd - t.getDay() + 7) % 7;                     // friday: the coming one (today on a Friday)
      if (/^next$/i.test(m[1] || '')) {                            // next friday: next week's
        const toSunday = 7 - t.getDay();
        if (ahead < toSunday) ahead += 7;
      }
      return addDaysTo(t, ahead);
    } },
  { re: new RegExp(`${LEAD}\\bthe\\s+(\\d{1,2})(?:st|nd|rd|th)\\b`, 'i'),
    day: (m, t) => {
      const n = Number(m[1]);
      let d = new Date(t.getFullYear(), t.getMonth(), n);
      if (d.getDate() !== n) return null;
      if (d < t) d = new Date(t.getFullYear(), t.getMonth() + 1, n);
      return d.getDate() === n ? d : null;
    } },
];
/* "sat", "sun", "wed": words too, so a short day name counts only with "on"/"this"/"next"
 * (or a time) beside it, or at the very end of the message. */
const SHORT_DAY = /^(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)$/i;

/* Finds the first day a message names: { key: 'YYYY-MM-DD', rest: the text without
 * those words, part: 'am'/'pm' for "tomorrow morning"/"tonight" } or null. */
export function findDay(text, now = new Date()) {
  const s = String(text || '');
  const today = midnight(now);
  let best = null;
  for (const p of DAY_PATTERNS) {
    const m = s.match(p.re);
    if (!m) continue;
    if (p.weekday && SHORT_DAY.test(m[2])) {
      const lead = /\b(on|by|for|due|until|till|before)\s+$/i.test(s.slice(0, m.index + m[0].length - m[2].length)) || !!m[1];
      const after = s.slice(m.index + m[0].length);
      if (!lead && after.trim() && !/^\s*(at|@|\d)/i.test(after)) continue;
    }
    const d = p.day(m, today);
    if (!d) continue;
    if (!best || m.index < best.index) best = { index: m.index, len: m[0].length, d };
  }
  if (!best) return null;
  let rest = s.slice(0, best.index) + ' ' + s.slice(best.index + best.len);
  let part = /\btonight\b|this\s+(afternoon|evening)/i.test(s.slice(best.index, best.index + best.len)) ? 'pm'
    : /this\s+morning/i.test(s.slice(best.index, best.index + best.len)) ? 'am' : '';
  const pm = rest.match(/\b(morning|afternoon|evening|night)\b/i);
  if (pm && !part) part = /morning/i.test(pm[1]) ? 'am' : 'pm';
  return { key: calDateKey(best.d), rest: tidy(rest), part };
}

/* A day the model or a message names on its own ("friday", "tomorrow", "2026-12-21",
 * "dec 21") as a date key, or null. */
export function resolveDay(value, now = new Date()) {
  const s = String(value ?? '').trim();
  if (!s || /^(null|none|undefined)$/i.test(s)) return null;
  const hit = findDay(s, now);
  return hit ? hit.key : null;
}

/* ───────────────────────── TIMES ───────────────────────── */
const CLOCK = '(\\d{1,2})(?::([0-5]\\d))?\\s*(a\\.m\\.|p\\.m\\.|am|pm|(?<=\\d)a\\b|(?<=\\d)p\\b)?';
const NAMED = '(noon|midday|midnight)';

function apOf(s) { return !s ? '' : /^p/i.test(s) ? 'pm' : 'am'; }
/* An hour and minute as minutes from midnight. Without am/pm: 1–6 are afternoon,
 * 7–11 morning ("dentist at 3", "standup at 9"), unless the message says which. */
export function clockMins(h, m, ap, hint) {
  h = Number(h); m = Number(m || 0);
  if (!(h >= 0 && h <= 24) || !(m >= 0 && m < 60)) return null;
  if (ap === 'pm') return ((h % 12) + 12) * 60 + m;
  if (ap === 'am') return (h % 12) * 60 + m;
  if (h >= 13 || h === 0) return (h % 24) * 60 + m;
  if (hint === 'pm') return ((h % 12) + 12) * 60 + m;
  if (hint === 'am') return (h % 12) * 60 + m;
  if (h === 12) return 12 * 60 + m;
  return (h <= 6 ? h + 12 : h) * 60 + m;
}
function namedMins(word) { return /midnight/i.test(word) ? 0 : 12 * 60; }
function hintOf(text) {
  if (/\b(tonight|evening|night|dinner|supper|afternoon|pm)\b/i.test(text)) return 'pm';
  if (/\b(morning|breakfast|am)\b/i.test(text)) return 'am';
  return '';
}
export function minsToHHMM(n) {
  n = Math.max(0, Math.min(1439, Math.round(n)));
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

/* Finds a time or a span of time in a message: { start, end (minutes, end may be
 * null), rest, strong } or null. strong: plainly a time (am/pm, a colon, "at",
 * "from", noon), not just two numbers ("2-3 apples"). "3", "3pm", "15:00", "noon", "3-4", "from 3 to 4:30pm",
 * "at 3 for 2 hours". */
export function findTime(text, hintText) {
  const s = String(text || '');
  const hint = hintOf(hintText ?? s);
  let m, start = null, end = null, idx = -1, len = 0, strong = true;
  const range = new RegExp(`(?:\\bfrom\\s+)?\\b(?:${CLOCK}|${NAMED})\\s*(?:-|–|—|to|till|until)\\s*(?:${CLOCK}|${NAMED})(?![\\d/])`, 'i');
  if ((m = s.match(range))) {
    const ap2 = apOf(m[7]);
    const endM = m[8] ? namedMins(m[8]) : clockMins(m[5], m[6], ap2, hint);
    let startM;
    if (m[4]) startM = namedMins(m[4]);
    else if (m[3]) startM = clockMins(m[1], m[2], apOf(m[3]), hint);
    else if (ap2 && endM !== null) {                               // "11-1pm", "2-4pm"
      const same = clockMins(m[1], m[2], ap2);
      const other = clockMins(m[1], m[2], ap2 === 'pm' ? 'am' : 'pm');
      startM = same !== null && same < endM ? same : other;
    } else startM = clockMins(m[1], m[2], '', hint);
    if (startM !== null && endM !== null) {
      start = startM;
      end = endM;
      if (!m[8] && !ap2 && Number(m[5]) <= 12) {                   // "3-4", "11-1": the next time after the start
        const twelve = clockMins(m[5], m[6], 'am');
        const cands = [twelve, twelve + 720].filter(x => x > start);
        end = cands.length ? cands[0] : start + 60;
      }
      if (end <= start) end = /midnight/i.test(m[8] || '') ? 1439 : start + 60;
      idx = m.index; len = m[0].length;
      strong = !!(m[3] || m[4] || m[7] || m[8] || m[2] || m[6]) || /^from\b/i.test(m[0]);
    }
  }
  if (start === null) {
    const single = [
      new RegExp(`\\b(?:at|@)\\s*(?:${CLOCK}|${NAMED})(?![\\d/:])`, 'i'),
      new RegExp(`\\b(\\d{1,2})(?::([0-5]\\d))?\\s*(a\\.m\\.|p\\.m\\.|am|pm)(?![a-z])`, 'i'),
      /\b(\d{1,2}):([0-5]\d)\b(?![\d/])/,
      new RegExp(`\\b${NAMED}\\b`, 'i'),
    ];
    for (const re of single) {
      if (!(m = s.match(re))) continue;
      let v;
      if (re.source.startsWith('\\b(?:at')) v = m[4] ? namedMins(m[4]) : clockMins(m[1], m[2], apOf(m[3]), hint);
      else if (/^\\b\(noon/.test(re.source)) v = namedMins(m[1]);
      else v = clockMins(m[1], m[2], apOf(m[3]), hint);
      if (v === null) continue;
      start = v; idx = m.index; len = m[0].length;
      break;
    }
  }
  if (start === null) return null;
  let rest = s.slice(0, idx) + ' ' + s.slice(idx + len);
  const dur = rest.match(/\bfor\s+((?:\d+(?:\.\d+)?|an?|one|two|three|four|half\s+an?)\s*(?:hours?|hrs?|h|minutes?|mins?|m)(?:\s+(?:and\s+)?\d+\s*(?:minutes?|mins?|m))?)\b/i);
  if (dur && end === null) {
    const d = parseLength(dur[1]);
    if (d) { end = Math.min(1439, start + d); rest = rest.replace(dur[0], ' '); }
  }
  return { start, end, rest: tidy(rest), strong };
}

/* ───────────────────────── LENGTHS AND MONEY ───────────────────────── */
/* How long something takes, in minutes: "30 min", "1h 30m", "1:30", "an hour",
 * "half an hour", "1.5 hours", "90". NaN when it isn't a length. */
export function parseLength(text) {
  const s = String(text ?? '').trim().toLowerCase().replace(/^(about|around|roughly|~)\s*/, '');
  if (!s) return NaN;
  let m;
  if (/^half\s+an?\s+hour$/.test(s)) return 30;
  if (/^(an?|one)\s+hour\s+and\s+a\s+half$/.test(s)) return 90;
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = s.match(/^(\d+(?:\.\d+)?|an?|one|two|three|four|five|six)\s*(?:h|hr|hrs|hour|hours)(?:\s*(?:and\s+)?(\d+)\s*(?:m|min|mins|minute|minutes)?)?$/))) {
    const h = /^\d/.test(m[1]) ? Number(m[1]) : wordNum(m[1]);
    return Math.round(h * 60 + Number(m[2] || 0));
  }
  if ((m = s.match(/^(\d+(?:\.\d+)?|an?|one|two|five|ten|fifteen|twenty|thirty|forty|forty-five|fifty)\s*(?:m|min|mins|minute|minutes)?$/))) {
    const words = { a: 1, an: 1, one: 1, two: 2, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50 };
    const n = /^\d/.test(m[1]) ? Number(m[1]) : words[m[1]];
    if (!/^\d/.test(m[1]) && !/m|min/.test(s)) return NaN;      // "a" alone is no length
    return Math.round(n);
  }
  return NaN;
}

/* An amount of money in a message: { amount, rest } or null. "$12", "$4.50",
 * "12 dollars", "20 bucks". */
export function findMoney(text) {
  const s = String(text || '');
  const m = s.match(/\$\s?(\d{1,6}(?:[.,]\d{1,2})?)(?!\d)/) || s.match(/\b(\d{1,6}(?:\.\d{1,2})?)\s?(?:dollars?|bucks|usd)\b/i);
  if (!m) return null;
  const amount = Math.round(Number(m[1].replace(',', '.')) * 100) / 100;
  if (!(amount > 0)) return null;
  return { amount, rest: tidy(s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)) };
}

/* ───────────────────────── NAMES ───────────────────────── */
const STOP = new Set(['the', 'a', 'an', 'my', 'list', 'lists', 'task', 'tasks', 'timer', 'timers', 'to', 'of', 'for', 'on', 'in', 'item', 'todo', 'routine', 'please']);
function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';     // groceries → grocery
  return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
}
/* How words sound, roughly: consonants by sound, vowels gone but the first. Two
 * words with the same key ("study"/"steady", "gym"/"jim") are near enough for a
 * name heard by the microphone. */
export function soundKey(word) {
  let w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  w = w.replace(/^kn|^gn|^pn|^wr/, m => m[1]).replace(/^x/, 's').replace(/ph/g, 'f').replace(/gh(?=[^aeiou]|$)/g, '')
    .replace(/dg(?=[eiy])/g, 'j').replace(/tch/g, 'ch').replace(/sch/g, 'sk').replace(/ck/g, 'k').replace(/q/g, 'k')
    .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/g(?=[eiy])/g, 'j').replace(/x/g, 'ks').replace(/z/g, 's')
    .replace(/sh|ch/g, 'x').replace(/th/g, '0').replace(/v/g, 'f').replace(/wh/g, 'w').replace(/d/g, 't').replace(/b/g, 'p');
  const first = w[0];
  const rest = w.slice(1).replace(/[aeiouyhw]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}
/* Edit distance as a likeness, 0–1. */
function likeness(a, b) {
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}
/* A word typed or heard (a) against a word of a name (b): 1 the same, or the
 * start of it ("prod" for "productivity"), or it with an ending ("gyms",
 * "studying"); 0.85 a slip of the keys or of the ear ("grocerys", "steady" for
 * "study"); 0 not it ("cardio" isn't "car"). */
function wordFit(a, b) {
  if (a === b || (a.length >= 3 && b.startsWith(a))) return 1;
  if (b.length >= 3 && a.startsWith(b) && (a.length - b.length <= 2 || /^(?:ing|ies|ers|ed)$/.test(a.slice(b.length)))) return 1;
  if (a.length >= 4 && b.length >= 4 && (likeness(a, b) >= 0.75 || soundKey(a) === soundKey(b))) return 0.85;
  if (a.length >= 3 && b.length >= 3 && /^[a-z]+$/.test(a + b) && soundKey(a).length >= 2 && soundKey(a) === soundKey(b)) return 0.8;   // "jim" heard for "gym"
  return 0;
}
export function nameTokens(s) {
  return String(s || '').toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w)).map(stem);
}
/* How well a name matches what someone typed, 0–1. Words in common (a word's start
 * counts: "gym" matches "Gym/Recovery", and so, for a little less, does a word
 * one slip away: "grocerys", or "steady" heard for "study"), most of all the
 * typed ones. */
export function matchScore(query, name) {
  const q = nameTokens(query), n = nameTokens(name);
  if (!q.length || !n.length) {
    const a = String(query || '').trim().toLowerCase(), b = String(name || '').trim().toLowerCase();
    return a && a === b ? 1 : 0;
  }
  const qs = q.join(' '), ns = n.join(' ');
  if (qs === ns) return 1;
  const qHit = q.reduce((sum, a) => sum + Math.max(0, ...n.map(b => wordFit(a, b))), 0) / q.length;
  const nHit = n.reduce((sum, b) => sum + Math.max(0, ...q.map(a => wordFit(a, b))), 0) / n.length;
  let s = 0.65 * qHit + 0.35 * nHit;
  if (qHit === 1 && (ns.includes(qs) || qs.includes(ns))) {
    s = Math.max(s, 0.75 + 0.2 * Math.min(qs.length, ns.length) / Math.max(qs.length, ns.length));
  }
  const qj = q.join(''), nj = n.join('');               // a word heard as two: "lawn dry" for "laundry"
  if (qj.length >= 5 && nj.length >= 5 && (soundKey(qj) === soundKey(nj) || likeness(qj, nj) >= 0.8)) s = Math.max(s, 0.8);
  return Math.min(0.99, s);
}
export const MATCH_MIN = 0.6;
/* The item whose name fits best: { item, score, tied: [items nearly as good] } or null. */
export function bestMatch(query, items, nameOf) {
  const scored = items.map(item => ({ item, score: matchScore(query, nameOf(item)) }))
    .filter(x => x.score >= MATCH_MIN)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const top = scored[0];
  const tied = scored.slice(1).filter(x => x.score >= top.score - 0.04 && nameOf(x.item).toLowerCase() !== nameOf(top.item).toLowerCase()).map(x => x.item);
  return { item: top.item, score: top.score, tied };
}

/* ───────────────────────── QUICK COMMANDS ───────────────────────── */
function tidy(s) {
  return String(s || '').replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/^[\s,;:.-]+|[\s,;:-]+$/g, '').trim();
}
function cleanText(s) {
  return tidy(String(s || '').replace(/^["“'‘]+|["”'’]+$/g, '').replace(/[.!]+$/, ''));
}
const VIEW_WORDS = { home: 'home', timer: 'timers', timers: 'timers', list: 'lists', lists: 'lists', daily: 'daily', calendar: 'calendar', schedule: 'calendar', budget: 'budget', money: 'budget', digest: 'digest', email: 'digest', settings: 'settings', setting: 'settings' };

/* Items in "milk, eggs and bread": split on commas, and on "and" when each piece
 * is a word or two (so "mac and cheese" alone stays one thing). */
function splitItems(text) {
  const byComma = text.split(/\s*,\s*(?:and\s+)?/).map(cleanText).filter(Boolean);
  const pieces = byComma.flatMap(p => {
    const parts = p.split(/\s+and\s+/i).map(cleanText).filter(Boolean);
    return parts.length > 1 && (byComma.length > 1 || parts.every(x => x.split(' ').length <= 2)) ? parts : [p];
  });
  return pieces.length ? pieces : [cleanText(text)];
}

/* "add soap to groceries": a thing put on a list. "add go to the gym", "add drive
 * to work": a task whose words have a "to" in them. */
const TO_VERBS = new Set(('go goes going drive walk run bike ride fly travel head come commute move send mail email text call write talk speak '
  + 'reply respond return give bring take hand deliver ship forward submit upload post transfer pay apply invite introduce explain show '
  + 'read listen switch change convert sign subscribe stick attach pin drop pick lend sell donate tell ask teach say link connect point '
  + 'turn look reach lead push copy save print get add put').split(' '));
function listLike(what, where) {
  const words = what.trim().split(/\s+/);
  return !TO_VERBS.has(words[0].toLowerCase()) && words.length <= 4 && where.trim().split(/\s+/).length <= 2;
}

/* The message as a question about the day: { do: 'ask', about, date } or null. */
function askOf(s, now) {
  const day = findDay(s, now);
  const date = day ? day.key : undefined;
  const q = s.toLowerCase();
  if (/\b(how much (can|could|should) i spend|budget|balance|money (do i have )?left|how much (money )?(have i|did i) spen[dt]|spent today|can i afford)\b/.test(q)) return { do: 'ask', about: 'budget' };
  if (/\b(how much time|time (left|remaining)|when (will|do|would) i (be )?(finish|done)|est(imated)?\.? finish|how long (do i have|is left|left))\b/.test(q)) return { do: 'ask', about: 'time' };
  if (/\b(which|what) timers? (are |is )?(running|on|going)\b/.test(q)) return { do: 'ask', about: 'timers' };
  if (/\b(calendar|schedule|agenda|events?|meetings?|appointments?)\b/.test(q) && /\b(what|whats|what's|any|anything|show|do i have|is there|how)\b|\?$/.test(q)) return { do: 'ask', about: 'calendar', date };
  if (/^(what'?s|whats|what is) (next|coming up|up next)\b/.test(q)) return { do: 'ask', about: 'calendar', date };
  if (/\b(what('?s| is| do i have| else)? (left|remaining|due|still to do|to do)|tasks? (left|remaining|for today|today|tomorrow|due)|what do i (still )?(have|need) to do|what('?s| is) on my (list|plate)|what should i do)\b/.test(q)) return { do: 'ask', about: 'tasks', date };
  /* "what do I have on friday?": the day, events and tasks both */
  if (/^(what do i have|what have i got|what am i doing|what'?s my day( look(ing)?)?( like)?|what does my day look like)\b/.test(q)) return { do: 'ask', about: 'day', date };
  return null;
}

/* Requests joined in one message: "add soap to groceries and then start
 * productivity", "finished my stretch and spent $6 on a smoothie". Only where
 * the joint is plain (";", "then", "also", "and" before a command word), so
 * "add milk and eggs" stays one request. */
const CLAUSE_SPLIT = /\s*(?:;|\.\s+(?=[a-z])|,?\s+and\s+then\s+|,?\s+then\s+|,?\s+also\s+|,?\s+and\s+(?=(?:add|remind|schedule|book|start|pause|stop|reset|check|mark|delete|remove|spent|paid|bought|log|open|uncheck|finished|put|take)\b))\s*/i;

/* Reads a message. ctx: { now, lists: [{ title, daily }], timers: [label] }.
 * Returns { actions: [...], multi: read as several requests } in the shape
 * assistdo.js runs, or null. */
export function quickParse(message, ctx = {}) {
  const parts = String(message || '').split(CLAUSE_SPLIT).map(x => x.trim()).filter(Boolean);
  if (parts.length > 1) {
    const each = parts.map(x => quickParseOne(x, ctx));
    if (each.every(Boolean)) return { actions: each.flatMap(x => x.actions), multi: true };
  }
  return quickParseOne(message, ctx);
}
function quickParseOne(message, ctx) {
  const now = ctx.now || new Date();
  const lists = ctx.lists || [];
  const timers = ctx.timers || [];
  let s = tidy(String(message || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"'));
  if (!s) return null;
  const bare = s.replace(/[.!]+$/, '').replace(/^(please|pls|hey|ok(ay)?|can you|could you|would you)\s+/i, '').replace(/\s+please$/i, '').trim();
  const one = a => ({ actions: [a] });
  let m;

  if (/^(help|\?|what can you do\??|commands|how does this work\??|what do you do\??)$/i.test(bare)) return one({ do: 'help' });
  if (/^(undo|undo (that|it|this)|take (that|it) back)$/i.test(bare)) return one({ do: 'undo' });
  if (/^(i'?m up|i am up|i woke up|woke up|i'?m awake|i am awake|start (my|the) day)$/i.test(bare)) return one({ do: 'woke_up' });

  if ((m = bare.match(/^(?:open|go to|show(?: me)?|switch to|take me to|view)\s+(?:the\s+|my\s+)?([a-z]+)(?:\s+(?:tab|page|view|screen))?$/i))) {
    const view = VIEW_WORDS[m[1].toLowerCase()];
    if (view) return one({ do: 'open', view });
  }

  const ask = /\?$/.test(s) || /^(what|whats|what's|when|how|which|do i|is there|are there|any)\b/i.test(bare) ? askOf(bare, now) : null;
  if (ask) return one(ask);

  if (/^(pause|stop|halt)\s+(all|everything|all\s+(?:the\s+|my\s+)?timers|(?:the\s+|my\s+)?timers?)$/i.test(bare)) return one({ do: 'timer', timer: 'all', op: 'pause' });
  if ((m = bare.match(/^(start|resume|begin|continue|unpause|pause|stop|reset|restart)\s+(?:the\s+|my\s+)?(?:timer\s+(?:for\s+)?)?(.+?)(?:\s+timer)?$/i))) {
    const hit = bestMatch(m[2], timers, t => t);
    if (hit) {
      const verb = m[1].toLowerCase();
      const op = /^(pause|stop)$/.test(verb) ? 'pause' : /^(reset|restart)$/.test(verb) ? 'reset' : 'start';
      return one({ do: 'timer', timer: hit.item, op });
    }
  }

  if ((m = bare.match(/^(?:add|put)\s+(?:the\s+|my\s+)?(.+?)(?:\s+list)?\s+(?:to|on|in|into)\s+(?:the\s+|my\s+)?timers?$/i))) {
    return one({ do: 'time_list', list: cleanText(m[1]), on: true });
  }
  if ((m = bare.match(/^(?:remove|take)\s+(?:the\s+|my\s+)?(.+?)(?:\s+list)?\s+(?:off|from|out of)\s+(?:the\s+|my\s+)?timers?$/i))) {
    return one({ do: 'time_list', list: cleanText(m[1]), on: false });
  }

  if ((m = bare.match(/^(?:estimate|set (?:the )?(?:estimate|time) (?:for|of|on))\s+(.+?)\s+(?:at|to|as|=)\s+(.+)$/i))
      || (m = bare.match(/^(.+?)\s+(?:takes|will take|should take|takes about|takes around|is going to take)\s+(.+)$/i))) {
    const minutes = parseLength(m[2]);
    if (Number.isFinite(minutes) && minutes > 0) return one({ do: 'set_estimate', task: cleanText(m[1]), minutes });
  }

  let money = findMoney(bare);
  const spentVerb = /^(i\s+)?(just\s+)?(spent|paid|bought)\b/i;
  if (!money && spentVerb.test(bare)) {
    const n = bare.match(/\b(\d{1,6}(?:\.\d{1,2})?)\b(?![:\/\d])/);
    if (n && Number(n[1]) > 0) money = { amount: Math.round(Number(n[1]) * 100) / 100, rest: tidy(bare.slice(0, n.index) + ' ' + bare.slice(n.index + n[0].length)) };
  }
  if (money && (spentVerb.test(bare) || /^(spent|spend|paid|pay|bought|buy|log|logged|expense|purchase|charge)\b/i.test(bare) || /^\$/.test(bare) || /\$\s?[\d.,]+$/.test(bare) || /\b(dollars?|bucks)$/i.test(bare))) {
    let title = money.rest
      .replace(/^(i\s+)?(just\s+)?(spent|spend|paid|pay|bought|buy|logged|log|expense|purchase|charge)\b\s*/i, '')
      .replace(/^(?:about|around|roughly|like|almost|nearly|approximately|maybe)\s+/i, '')     // "spent about $12 on lunch"
      .replace(/^(on|for|at)\s+/i, '').replace(/\s+(on|for)$/i, '');
    if (/^(an?|the|some)\s+/i.test(title) && title.split(' ').length > 1) title = title.replace(/^(an?|the|some)\s+/i, '');
    return one({ do: 'spend', amount: money.amount, title: cleanText(title) || 'Purchase' });
  }

  if ((m = bare.match(/^(?:uncheck|untick|unmark|reopen|un-check)\s+(.+)$/i))
      || (m = bare.match(/^mark\s+(.+?)\s+(?:as\s+)?(?:not done|undone|incomplete|unfinished|not finished)$/i))) {
    return one({ do: 'check_task', task: cleanText(m[1]), done: false });
  }
  if ((m = bare.match(/^(?:check off|check|tick off|tick|cross off|cross out|complete|finish|mark)\s+(.+?)(?:\s+(?:as\s+)?(?:done|complete|completed|finished|off))?$/i))
      || (m = bare.match(/^(?:i\s+)?(?:did|finished|finish|completed|done with|am done with|'m done with)\s+(.+)$/i))
      || (m = bare.match(/^done\s*[:,-]?\s+(.+)$/i))
      || (m = bare.match(/^(.+?)\s+(?:is\s+|are\s+)?(?:done|finished|complete|completed)$/i))) {
    const task = cleanText(m[1]).replace(/^(the|my)\s+/i, '');
    if (task) return one({ do: 'check_task', task, done: true });
  }

  if ((m = bare.match(/^(?:delete|remove|drop|get rid of|scratch)\s+(.+?)(?:\s+from\s+(?:the\s+|my\s+)?(.+?)(?:\s+list)?)?$/i))) {
    if (!/\b(timers?)$/i.test(m[2] || '')) return one({ do: 'remove_task', task: cleanText(m[1]).replace(/^(the|my)\s+/i, ''), list: m[2] ? cleanText(m[2]) : undefined });
  }

  /* An event: a time of day in it, or "schedule …", "… to my calendar". */
  const calWords = /\s+(?:to|on|in)\s+(?:the\s+|my\s+)?(?:calendar|schedule|agenda)\b/i;
  const eventVerb = /^(?:add\s+(?:an?\s+)?event|new event|event|schedule|book|plan|put)\s*:?\s*/i;
  const time = findTime(bare);
  const timed = !!time && (time.strong || !!findDay(bare, now));
  if (timed || (eventVerb.test(bare) && !/^put\b/i.test(bare)) || calWords.test(bare)) {
    let body = bare.replace(calWords, ' ');
    const day = findDay(body, now);
    if (day) body = day.rest;
    const t = findTime(body, bare);
    if (t && (t.strong || day)) {
      let title = cleanText(t.rest
        .replace(eventVerb, '')
        .replace(/^(?:add|remind me to|remind me about|remember to|i have|i've got|ive got|there'?s)\s+/i, '')
        .replace(/\s+(?:at|from|on)$/i, ''));
      title = title.replace(/^(an?|the)\s+/i, (x, a) => (title.split(' ').length > 1 ? '' : x));
      if (title) {
        return one({ do: 'add_event', title: title.charAt(0).toUpperCase() + title.slice(1), date: day ? day.key : calDateKey(now), start: minsToHHMM(t.start), end: t.end !== null ? minsToHHMM(t.end) : null });
      }
    } else if (eventVerb.test(bare) || calWords.test(bare)) {
      let title = cleanText(body.replace(eventVerb, '').replace(/^add\s+/i, ''));
      title = title.replace(/^(an?|the)\s+/i, (x) => (title.split(' ').length > 1 ? '' : x));     // "schedule a vet appointment …"
      if (title) return one({ do: 'add_event', title: title.charAt(0).toUpperCase() + title.slice(1), date: day ? day.key : null, start: null, end: null });
    }
  }

  if ((m = bare.match(/^(?:add|put|new task|new|todo|to-do|to do|task|remind me to|remember to|i need to|need to|i have to|i gotta|create)\s*:?\s+(.+)$/i))) {
    let body = m[1];
    let list;
    const day = findDay(body, now);
    if (day) body = day.rest;
    const target = body.match(/^(.+?)\s+(?:to|on|onto|in|into)\s+(?:the\s+|my\s+)?(.+?)(\s+list)?$/i);
    let full;
    if (target) {
      const named = bestMatch(target[2], lists, l => l.title);
      if (named) { list = named.item.title; body = target[1]; }
      else if (/^(day by day|today|my day|inbox)$/i.test(target[2])) body = target[1];
      else if (target[3] || listLike(target[1], target[2])) {      // a list that isn't there: assistdo.js says so, and offers both
        list = cleanText(target[2]); if (!target[3]) full = cleanText(body); body = target[1];
      }
    }
    const items = list ? splitItems(body) : [cleanText(body)];
    const date = day ? day.key : undefined;
    const actions = items.filter(Boolean).map(text => ({ do: 'add_task', text, list, date, ...(full && items.length === 1 ? { full } : {}) }));
    return actions.length ? { actions } : null;
  }

  return null;
}
