/* assistvocab.js — The words Focus already knows, given to the speech model as a hint
 * (assistvoice.js, Accurate only: Whisper reads a short "prompt" as the text that came
 * before, and then spells those words the same way). Your list and timer names, and
 * the names of people in your tasks and events ("call Priya", "Lunch with Darnell"),
 * so "Siobhan" isn't written "Shivorn". Pure: no DOM, no state. */

const NOT_NAMES = new Set([
  'I', 'Im', 'Ive', 'Ill', 'Id', 'OK', 'Okay', 'Today', 'Tomorrow', 'Tonight', 'Yesterday', 'Morning', 'Evening', 'Afternoon', 'Night', 'Noon',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Jan', 'Feb', 'Mar', 'Apr', 'Jun', 'Jul', 'Aug', 'Sep', 'Sept', 'Oct', 'Nov', 'Dec',
  'Mom', 'Dad', 'Mum', 'The', 'And', 'For', 'With', 'From', 'To', 'At', 'On', 'In', 'Of', 'Day', 'Week', 'Month', 'Year', 'Daily', 'Weekly',
  'AM', 'PM', 'Am', 'Pm', 'All', 'New', 'Call', 'Email', 'Text', 'Meet', 'Meeting', 'Lunch', 'Dinner', 'Coffee', 'Breakfast',
]);

/* Capitalized words after the first, as written in tasks and events: the people
 * (and places and titles) you talk about. Most used first. */
export function namesIn(texts, max = 20) {
  const count = new Map();
  (texts || []).forEach((t, i) => {
    const words = String(t || '').split(/\s+/).slice(1);
    for (const raw of words) {
      const w = raw.replace(/['’]s$/i, '').replace(/[^A-Za-z'’-]/g, '').replace(/['’-]+$/, '');
      if (!/^[A-Z][a-z]{2,}(?:[-'’][A-Z]?[a-z]+)?$/.test(w) || NOT_NAMES.has(w)) continue;
      const c = count.get(w) || { n: 0, last: -1 };
      c.n++; c.last = i;
      count.set(w, c);
    }
  });
  return [...count.entries()].sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last).slice(0, max).map(([w]) => w);
}

/* The prompt: the known words in one line, "groceries, errands, study, Priya.",
 * each once, kept short (Whisper reads at most ~220 prompt tokens, and every one
 * costs a little time). '' when there's nothing to say. List and timer names go in
 * lowercase, people's names as written: Whisper copies the prompt's style, and a
 * Title Case prompt had it write "Add Return Library Books" (tests/voice-eval/v2).
 * title: the Title Case prompt, for comparing. */
export function voicePrompt({ lists = [], timers = [], names = [] } = {}, { maxChars = 360, title = false } = {}) {
  const nameOf = new Map(names.map(n => [String(n || '').toLowerCase(), String(n || '')]));
  const plain = w => (title ? w : w.split(' ').map(x => (/^[A-Z0-9]{2,}$/.test(x) ? x : nameOf.get(x.toLowerCase()) || x.toLowerCase())).join(' '));
  const seen = new Set();
  const words = [];
  let chars = 0;
  for (const raw of [...lists.map(plain), ...timers.map(plain), ...names]) {
    const w = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const key = w.toLowerCase();
    if (!w || seen.has(key)) continue;
    if (chars + w.length + 2 > maxChars) break;
    seen.add(key);
    words.push(w);
    chars += w.length + 2;
  }
  return words.length ? `${words.join(', ')}.` : '';
}
