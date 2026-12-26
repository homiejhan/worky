/* assistheard.js — What the microphone heard, tidied before the assistant reads it
 * (assistant.js, for spoken messages only). Speech models write numbers as words
 * and mishear short command words, and the quick commands (assistparse.js) want
 * "$12", "3 to 4", "30 min" and "add". So: filler and a "hey Focus" go, number
 * words become digits (money, times and dates too), times written the way Whisper
 * writes them ("at 3.30", "at 330") become 3:30, and the usual mishearings are put
 * right ("at milk to groceries", "check of laundry", "mark cardio is done", "add by
 * a card", "start the work time here"). The capital a speech model gives the first
 * word goes, as if it had been typed. Names are left alone: assistparse.js matches
 * them forgivingly. Each fix comes from real transcripts (tests/voice-eval). Pure:
 * no DOM, no state. */

const SMALL = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORDINAL = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
};
const MONTHS = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/i;
function suffix(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
}

/* "twenty five" → 25, "one hundred and twenty" → 120, "the twenty first" → "the 21st"
 * (an ordinal only where it's a date: after "the" or a month, or before "of"). */
export function numberWords(text) {
  const src = String(text || '').replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-(?=[a-z])/gi, '$1 ');
  const parts = src.split(/(\s+)/);                 // words, with the spaces between them kept
  const word = i => (parts[i] || '').toLowerCase().replace(/[^a-z]/g, '');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const w = word(i);
    const isStart = SMALL[w] !== undefined || TENS[w] !== undefined || (ORDINAL[w] !== undefined && dateSpot(i)) || (w === 'a' && word(i + 2) === 'hundred');
    if (!isStart || /\s/.test(parts[i])) { out.push(parts[i]); continue; }
    let value = 0, j = i, last = i, ord = false;
    while (j < parts.length) {
      const x = word(j);
      if (x === 'a' && j === i && word(j + 2) === 'hundred') {
        value = 1; last = j;                        // "a hundred …"
      } else if (SMALL[x] !== undefined && (value === 0 || (value >= 20 && value % 10 === 0 && value % 100 !== 0) || (value >= 100 && value % 100 === 0))) {
        value += SMALL[x]; last = j;
      } else if (TENS[x] !== undefined && (value === 0 || (value >= 100 && value % 100 === 0))) {
        value += TENS[x]; last = j;
      } else if (x === 'hundred' && value >= 1 && value <= 9) {
        value *= 100; last = j;
      } else if (ORDINAL[x] !== undefined && (value === 0 || (value >= 20 && value % 10 === 0)) && dateSpot(i)) {
        value += ORDINAL[x]; last = j; ord = true; break;
      } else if (x === 'and' && value >= 100 && value % 100 === 0 && (SMALL[word(j + 2)] !== undefined || TENS[word(j + 2)] !== undefined)) {
        // "one hundred and twenty": keep going
      } else break;
      if (ord) break;
      j += 2;                                       // (over the space)
    }
    const trail = (parts[last].match(/[^a-z]+$/i) || [''])[0];   // a comma or full stop after the number stays
    out.push(ord ? `${value}${suffix(value)}${trail}` : `${value}${trail}`);
    i = last;
  }
  return out.join('');

  function dateSpot(i) {
    const before = (parts[i - 2] || '').toLowerCase().replace(/[^a-z]/g, '');
    const after = (parts[i + 2] || '').toLowerCase().replace(/[^a-z]/g, '');
    let k = i, w = word(i);                          // "twenty first": the ordinal is the last word
    while (TENS[w] !== undefined && ORDINAL[word(k + 2)] !== undefined) { k += 2; w = word(k); }
    const afterOrd = (parts[k + 2] || '').toLowerCase().replace(/[^a-z]/g, '');
    return before === 'the' || MONTHS.test(before) || afterOrd === 'of' || after === 'of';
  }
}

/* Digits read back into the shapes the commands know: money, times, ranges. */
const NOT_A_TIME = String.raw`(?!\.?\d|\s*(?:dollars?|bucks|cents?|%|percent|minutes?|mins?|hours?|hrs?|seconds?|secs?|people|times|miles|pounds|kg)\b)`;
const TIME_WORD = '(at|from|until|till|to|by|around|about|between|before|after)';
const DOT_TIME = new RegExp(String.raw`\b${TIME_WORD}\s+0?(1[0-2]|[1-9])\.([0-5]\d)\b${NOT_A_TIME}`, 'gi');        // "at 3.30"
const RUN_TIME = new RegExp(String.raw`\b${TIME_WORD}\s+(1[0-2]|[1-9])([0-5]\d)\b${NOT_A_TIME}`, 'gi');            // "at 330"
const RANGE_END = new RegExp(String.raw`(\d:\d\d(?:\s*[ap]m)?\s+(?:and|to|-)\s+)0?(1[0-2]|[1-9])\.?([0-5]\d)\b${NOT_A_TIME}`, 'gi');   // "3:30 to 430"
const MONEY_TALK = /^(?:i\s+)?(?:just\s+)?(?:spent|paid|bought|cost|costs|log|logged|charged)\b/i;   // (not "pay rent at 3.30": a reminder)
function shapes(text) {
  const s = text
    .replace(/\b(\d+)\s*dollars?\s*(?:and\s+)?(\d{1,2})\s*cents?\b/gi, (m, d, c) => `$${d}.${c.padStart(2, '0')}`)
    .replace(/\b(\d+)\s*dollars?\s+(\d{2})\b/gi, (m, d, c) => `$${d}.${c}`)
    .replace(/\b(\d+(?:\.\d{1,2})?)\s*(?:dollars?|bucks|usd)\b/gi, '$$$1')
    .replace(/\ba\s+(?:dollar|buck)\b/gi, '$$1')
    .replace(/\b(\d{1,2})\s*cents?\b/gi, (m, c) => `$0.${c.padStart(2, '0')}`)
    .replace(/\b(\d{1,2})\s*o['’]?\s?clock\b/gi, '$1')
    .replace(/\b([ap])\.?\s?m\.?(?=\s|$|[,.?!])/gi, (m, x) => `${x.toLowerCase()}m`)
    .replace(/\b(1[0-2]|[1-9])\s+(?:oh|o|zero)\s+([1-9])\b/gi, '$1:0$2')                 // "3 oh 5" → 3:05
    .replace(/\bhalf[\s-]+past\s+(1[0-2]|[1-9])\b/gi, '$1:30')                            // "half past 2", "half-past 2" → 2:30
    .replace(/\b(?:a\s+)?quarter\s+past\s+(1[0-2]|[1-9])\b/gi, '$1:15')                   // "quarter past 3" → 3:15
    .replace(/\b(?:a\s+)?quarter\s+(?:to|till|of)\s+(1[0-2]|[1-9])\b/gi, (m, h) => `${Number(h) === 1 ? 12 : Number(h) - 1}:45`)   // "quarter to 5" → 4:45
    .replace(/\b(1[0-2]|[1-9])(:[0-5]\d)?\s+(?:o['’]?\s?clock\s+)?in\s+the\s+morning\b/gi, '$1$2 am')                          // "10 in the morning" → 10 am
    .replace(/\b(1[0-2]|[1-9])(:[0-5]\d)?\s+(?:o['’]?\s?clock\s+)?(?:in\s+the\s+(?:afternoon|evening)|at\s+night)\b/gi, (m, h, mm) => `${h}${mm || ''} ${Number(h) === 12 && /night/i.test(m) ? 'am' : 'pm'}`)   // "8 in the evening" → 8 pm
    .replace(/\b(1[0-2]|[1-9])\s+([1-5]\d)(?=\s*(?:am|pm)\b)/gi, '$1:$2')                 // "3 30 pm" → 3:30 pm
    .replace(/\b(at|from|until|till|to|by|and)\s+(1[0-2]|[1-9])\s+([1-5]\d)\b/gi, '$1 $2:$3');   // "at 9 15" → at 9:15
  /* Whisper writes "at 3.30", smaller models "at 330": a time when a time word or am/pm
   * is next to it, and never money ("$3.30", "3.30 dollars", "spent about 3.50") */
  if (MONEY_TALK.test(s)) {                         // "spent 6 50 on coffee" → $6.50
    return s.replace(/^((?:i\s+)?(?:just\s+)?(?:spent|paid|bought|cost|costs|log|logged|charged)\s+(?:about\s+|around\s+)?|.*?\bfor\s+)(\d{1,3})\s+(\d{2})\b(?!\s*(?:dollars?|bucks|cents?|minutes?|mins?|hours?|%|percent))/i, (m, pre, d, c) => `${pre}$${d}.${c}`);
  }
  return s.replace(/\b((?:1[0-2]|[1-9])[.:]?[0-5]\d)s\b/g, '$1')                   // "at 445s", "4.45s": a stray plural s
    .replace(DOT_TIME, '$1 $2:$3')
    .replace(/(^|[^$\d.])\b0?(1[0-2]|[1-9])\.([0-5]\d)(?=\s*(?:am|pm)\b)/gi, '$1$2:$3')
    .replace(RUN_TIME, '$1 $2:$3')
    .replace(RANGE_END, '$1$2:$3');
}

/* The usual mishearings, most at the start of a command, and filler. */
const TIMER_VERB = '(?:start|resume|begin|continue|unpause|pause|stop|reset|restart)';
const TIME_HEARD = new RegExp(String.raw`^(${TIMER_VERB}\s+.+?)\s+time(?:-o|-own|\s+o|\s+own|\s+here|\s+her|out)([.!]?)$`, 'i');   // "start the work time here"
function commandWords(text) {
  let s = text.trim();
  for (let k = 0; k < 3; k++) {
    s = s.replace(/^(?:um+|uh+|er+|erm|hmm+|so|okay|ok|oh|hey|hi|well|alright|all right|right|also|actually|then|and then|and now|now|sorry|oops|by the way)[,.!]?\s+/i, '')
      .replace(/^(?:hey\s+|hay\s+|pay\s+|ok\s+|okay\s+)?focus[,.!]?\s+/i, '')                // ("Pay focus" is "hey Focus" misheard)
      .replace(/^and\s+(?=(?:add|put|remind|undo|uncheck|check off|tick off|mark|delete|remove|spent|paid|bought|what|what's|when|how|also|then|by the way)\b)/i, '');   // "and add …", not "add add …"
  }
  s = s.replace(/[\s,]+(?:please|thanks|thank you)[.!]?$/i, '')
    .replace(/\bto-(morrow|day|night)\b/gi, 'to$1')                                     // "to-morrow"
    .replace(/\b(?:to\s?day|today)\s+by\s+day\b/gi, 'to day by day')                    // "add cardio today by day"
    .replace(/\bpick-?up\b(?=\s+(?!trucks?\b|lines?\b)[a-z])/gi, m => (m[0] === 'P' ? 'Pick up' : 'pick up'))
    .replace(/\bdr\.?\s+(?=(?:appointment|appt|visit|check-?up)\b)/gi, 'doctor ')
    .replace(/\b([A-Z][a-z]+)-([A-Z][a-z]+)\b/g, '$1 $2')                                // "Parent-Teacher Conference"
    .replace(/,\s+(?=(?:on\s+|at\s+|this\s+|next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight)\b)/gi, ' ')   // "…Conference, Wednesday at 5"
    .replace(/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+and\s+(?=(?:1[0-2]|[1-9])(?::[0-5]\d)?(?:\s*[ap]\.?m\.?|\s+in\s+the\b|\s+o'?clock|[.!]?$))/gi, '$1 at ')   // "tomorrow and 10 in the morning"
    .replace(/\bchoose\s?-?day(?=\s+(?:at|from|morning|afternoon|evening|night|noon|\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|[.!?]?$)/gi, 'Tuesday');   // "dentist choose day three to four"
  s = s.replace(/^((?:add|put)\s+[^,]+?),\s+(?![^,]*\band\b)([^,]+?\s+(?:to|on|onto|in|into)\s+\S)/i, '$1 $2');   // "Add expense, report to office": a pause, not a list
  if (/^(at|ad|ads|adds|and|odd|had|at a)\s+(?![\d$])\S/i.test(s) && /\s(to|on|in|into|onto)\s/i.test(s)) s = s.replace(/^(at a|at|ads|adds|ad|and|odd|had)\s+/i, 'add ');
  s = s.replace(/^and\s+(?=(?:start|resume|pause|stop|reset|check|tick|schedule|book|open|show)\b)/i, '');   // "and start the study timer" (with "to …" after it, it was "add": "and book flights to deadlines")
  s = s.replace(/^for\s+(?=.+?\s(?:on|in|to|onto|into)\s+(?:my|the)\s+\S+(?:\s+\S+)?\s+list[.!]?$)/i, 'put ')    // "For coffee beans on my shopping list": "put", misheard
    .replace(/^and\s+(?=buy\s|by\s+(?:a|an|some|more|new)\s)/i, 'add ')                       // (not "and by the way")
    .replace(/^((?:add|put)\s+|(?:remind me|i need|need|i have|have|i gotta)\s+to\s+)by\s+(?!the\s+(?:way|end|time)\b)(?=(?:a|an|the|some|more|new|me|tickets?|gifts?|presents?|groceries|food|milk|eggs|bread)\b)/i, '$1buy ')
    .replace(/^(add|put)\s+(?!.*\s(?:to|on|onto|in|into)\s+(?:the\s+|my\s+)?day by day[.!]?$)(.+?)\s+day by day([.!]?)$/i, '$1 $2 to day by day$3')
    .replace(/^(check|chick|tick|cross)\s+of\b/i, (m, w) => `${w.toLowerCase() === 'chick' ? 'check' : w} off`)
    .replace(/^(?:on|un|an)\s?(?:check|tack|tech|tek|chuck)\b/i, 'uncheck')
    .replace(/^(?:paws|pours|pores|poor'?s)\b/i, 'pause')
    .replace(/^re\s+set\b/i, 'reset')
    .replace(/^s(?:c?h)edd?u(?:a|e)?le?\b/i, 'schedule')
    .replace(/^remind me too\b/i, 'remind me to')
    .replace(/^(pause|stop)\s+(?:(?:old|all)[\s-]+(?:timers?|timings?)|alzheimer'?s)(?=[\s.!]|$)/i, '$1 all timers')   // "pause old-timers", "stop all timings", "stop Alzheimer's"
    .replace(/^(add|put)\s*,\s*(?=[a-z])/i, '$1 ')                                       // "Add, submit the grant report to deadlines"
    .replace(/^(?:mark|marc|marks|marked)\s+(.+?)\s+(?:is|was|as|has)\s+(done|complete|completed|finished|not done|undone)([.!]?)$/i, 'mark $1 as $2$3')
    .replace(/^jim(?=\s+(?:today|tonight|tomorrow|this|next|on|at|from|every|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu|thurs?|fri|sat|sun|\d+(?::\d\d)?(?:\s*[ap]\.?m\.?)?)\b)/i, 'gym')   // the gym, before a day or time
    .replace(TIME_HEARD, '$1 timer$2')
    .replace(/^(?:a|uh|the)\s+(?=done\s)/i, '')
    .replace(/^(?:undoed|undone|un do|undue)([.!]?)$/i, 'undo$1')
    .replace(/^help\s+(?:it|me)([.!?]?)$/i, 'help$1')
    .replace(/^(add|put)(\s+\S.*?)\s+(?:two|too)\s+(?=(?:my\s+|the\s+)?[a-z]+(?:\s+list)?[.!]?$)/i, '$1$2 to ');
  return s;
}

/* What Whisper writes for a cough, a knock or a breath when no words were said
 * (tests/voice-eval: 20 of 20 no-speech clips got words like these, with or without
 * a prompt; Moonshine writes nothing). Treated as nothing heard. */
const NOT_WORDS = /^(?:you|so|oh|uh|um|hmm+|mm+|ah|shh+|sh|pfft|phew|psst|whoosh|swoosh|squeak|shoo|thank you|thanks|thanks for watching|thank you for watching|bye|bye bye|okay|ok|yeah|the|and|and now|i|i'?m|i'?m sorry|sorry|a|\.+)$/i;
export function heardNothing(text) {
  if (/^(?:[Hh]i|[Hh]ello|[Hh]ey)[,!]?\s+[Ii]['’]?m\s+[A-Z][a-z]+[.!]?$/.test(String(text || '').trim())) return true;   // "Hi, I'm Marcus." (a name from the prompt; "hey, I'm up" stays)
  const s = String(text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || NOT_WORDS.test(s)) return true;
  const words = s.split(' ');
  if (words.every(w => NOT_WORDS.test(w))) return true;                                // "shh shh", "so you"
  if (new Set(words).size <= 2 && /\b(\w+)(?: \1){2,}\b/.test(s)) return true;         // "la la la la"
  return /^i'?m going to (?:(?:be )?\w+ a little bit of|go back to the|go to the hospital$)/.test(s);   // "I'm going to (be doing) a little bit of a …", "I'm going to go to the hospital."
}

/* A transcript made ready for the quick commands ('' when there's nothing in it). */
export function heardClean(text) {
  let s = String(text || '')
    .replace(/\[[^\]]*\]|\((?:music|laughs?|laughter|applause|inaudible|silence|blank_audio|noise|coughs?)\)/gi, ' ')
    .replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
  if (!/[a-z0-9]/i.test(s) || heardNothing(s)) return '';
  s = commandWords(s);
  s = shapes(numberWords(s));
  s = s.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
  /* The first word's capital is the model's, not yours ("Cardio takes 30 minutes"): it goes.
   * "I", "I'm" and "ABC" keep theirs. */
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}
