/* The assistant (js/assistant.js, assistparse.js, assistdo.js, assistai.js): the
 * chat button's panel does what a message asks. Quick commands read the usual
 * phrasings without a model: days, times, amounts and lengths are worked out by
 * Focus. Each change goes through the app's own state (saved, synced, on every
 * screen) and can be undone from the reply; deleting asks first. With Local AI on
 * (a stand-in engine here: the real one is a Qwen3.5 model in the browser), the
 * messages the quick commands can't read go to the model, and what it returns is
 * checked before anything is done.
 * Run: npm test -- assistant (or node --experimental-vm-modules tests/test_assistant.js) */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { loadApp, ROOT } = require('./load-app');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (got ${JSON.stringify(a)})`); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(15); }
  return fn();
}
const BOOT = { 'focus-tour-done': '1' };
const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

(async () => {
  const P = await import(pathToFileURL(path.join(ROOT, 'js', 'assistparse.js')).href);
  const now = new Date(2026, 11, 17, 15, 40);           // Thursday, December 17, 2026, 3:40 pm
  const ctx = {
    now,
    lists: [{ title: 'Groceries' }, { title: 'Errands' }, { title: 'Morning', daily: true }],
    timers: ['Productivity Timer', 'Personal Development', 'Time with God', 'Skill Development'],
  };
  const parse = s => JSON.stringify(P.quickParse(s, ctx));

  console.log('\n── 1. Days, times, lengths and amounts ──');
  const day = s => (P.findDay(s, now) || {}).key;
  eq(day('call mom tomorrow'), '2026-12-18', '“tomorrow” is the next day');
  eq(day('pay rent friday'), '2026-12-18', 'a weekday is the coming one');
  eq(day('pay rent next friday'), '2026-12-25', '“next friday” is next week’s');
  eq(day('dentist tuesday'), '2026-12-22', 'tuesday: five days on');
  eq(day('by the 21st'), '2026-12-21', 'the 21st of this month');
  eq(day('on dec 3'), '2027-12-03', 'a date already past this year is next year’s');
  eq(day('due 12/25'), '2026-12-25', 'month/day');
  eq(day('in 2 weeks'), '2026-12-31', 'in two weeks');
  eq(day('this weekend'), '2026-12-19', 'the weekend is Saturday');
  eq(day('i sat down'), undefined, '“sat” inside a sentence is not Saturday');
  eq(day('meet sat at 2'), '2026-12-19', 'but “sat at 2” is');
  eq((P.findDay('call tomorrow morning', now) || {}).part, 'am', '“tomorrow morning” says morning');
  const t = s => { const x = P.findTime(s); return x ? [x.start, x.end] : null; };
  eq(JSON.stringify(t('dentist 3 to 4')), '[900,960]', '“3 to 4” is 3–4pm');
  eq(JSON.stringify(t('call 11-1')), '[660,780]', '“11-1” is 11am–1pm');
  eq(JSON.stringify(t('standup at 9')), '[540,null]', '“at 9” is 9am');
  eq(JSON.stringify(t('lunch at noon')), '[720,null]', 'noon');
  eq(JSON.stringify(t('from 2 to 3:30pm')), '[840,930]', '“from 2 to 3:30pm”');
  eq(JSON.stringify(t('dinner at 8')), '[1200,null]', 'dinner at 8 is in the evening');
  eq(JSON.stringify(t('run at 7am for 2 hours')), '[420,540]', '“for 2 hours” sets the end');
  eq(JSON.stringify(t('15:00')), '[900,null]', '24-hour time');
  eq(t('buy 2 apples'), null, 'a bare number is no time');
  eq(P.findTime('2-3 apples').strong, false, '“2-3 apples” is only weakly a time');
  eq(P.parseLength('30 min'), 30, '30 min');
  eq(P.parseLength('1h 30m'), 90, '1h 30m');
  eq(P.parseLength('an hour'), 60, 'an hour');
  eq(P.parseLength('half an hour'), 30, 'half an hour');
  eq(P.parseLength('1.5 hours'), 90, '1.5 hours');
  ok(Number.isNaN(P.parseLength('soon')), '“soon” is no length');
  eq((P.findMoney('spent $12.50 on lunch') || {}).amount, 12.5, '$12.50');
  eq((P.findMoney('20 bucks for gas') || {}).amount, 20, '20 bucks');
  ok(P.matchScore('gym', 'Gym/Recovery') >= P.MATCH_MIN, '“gym” matches Gym/Recovery');
  ok(P.matchScore('workout', 'Morning Workout/Stretch') >= P.MATCH_MIN, '“workout” matches Morning Workout/Stretch');
  ok(P.matchScore('cardio', 'Morning Workout') < P.MATCH_MIN, '“cardio” does not match Morning Workout');

  console.log('\n── 2. Quick commands ──');
  const cases = [
    ['add milk to groceries', '[{"do":"add_task","text":"milk","list":"Groceries"}]'],
    ['add milk and eggs to groceries', '[{"do":"add_task","text":"milk","list":"Groceries"},{"do":"add_task","text":"eggs","list":"Groceries"}]'],
    ['add milk, eggs and bread to my groceries list', '[{"do":"add_task","text":"milk","list":"Groceries"},{"do":"add_task","text":"eggs","list":"Groceries"},{"do":"add_task","text":"bread","list":"Groceries"}]'],
    ['remind me to call mom tomorrow', '[{"do":"add_task","text":"call mom","date":"2026-12-18"}]'],
    ['add stretch to my bedtime list', '[{"do":"add_task","text":"stretch","list":"bedtime"}]'],
    ['add 2-3 apples to groceries', '[{"do":"add_task","text":"2-3 apples","list":"Groceries"}]'],
    ['dentist tuesday 3 to 4', '[{"do":"add_event","title":"Dentist","date":"2026-12-22","start":"15:00","end":"16:00"}]'],
    ['remind me to call mom at 5', '[{"do":"add_event","title":"Call mom","date":"2026-12-17","start":"17:00","end":null}]'],
    ['standup 9-9:30 tomorrow', '[{"do":"add_event","title":"Standup","date":"2026-12-18","start":"09:00","end":"09:30"}]'],
    ['schedule dentist tuesday', '[{"do":"add_event","title":"Dentist","date":"2026-12-22","start":null,"end":null}]'],
    ['schedule a vet appointment for saturday', '[{"do":"add_event","title":"Vet appointment","date":"2026-12-19","start":null,"end":null}]'],
    ['put coffee beans on my groceries list', '[{"do":"add_task","text":"coffee beans","list":"Groceries"}]'],
    ['spent $12 on lunch', '[{"do":"spend","amount":12,"title":"lunch"}]'],
    ['spent 30 on gas', '[{"do":"spend","amount":30,"title":"gas"}]'],
    ['spent about $12 on lunch', '[{"do":"spend","amount":12,"title":"lunch"}]'],
    ['lunch $12', '[{"do":"spend","amount":12,"title":"lunch"}]'],
    ['done laundry', '[{"do":"check_task","task":"laundry","done":true}]'],
    ['laundry is done', '[{"do":"check_task","task":"laundry","done":true}]'],
    ['mark cardio as done', '[{"do":"check_task","task":"cardio","done":true}]'],
    ['uncheck cardio', '[{"do":"check_task","task":"cardio","done":false}]'],
    ['delete milk from groceries', '[{"do":"remove_task","task":"milk","list":"groceries"}]'],
    ['cardio takes 30 min', '[{"do":"set_estimate","task":"cardio","minutes":30}]'],
    ['start productivity', '[{"do":"timer","timer":"Productivity Timer","op":"start"}]'],
    ['pause all timers', '[{"do":"timer","timer":"all","op":"pause"}]'],
    ['reset skill development', '[{"do":"timer","timer":"Skill Development","op":"reset"}]'],
    ['add morning to timers', '[{"do":"time_list","list":"morning","on":true}]'],
    ["what's left today?", '[{"do":"ask","about":"tasks","date":"2026-12-17"}]'],
    ['how much can I spend today?', '[{"do":"ask","about":"budget"}]'],
    ["what's on my calendar tomorrow?", '[{"do":"ask","about":"calendar","date":"2026-12-18"}]'],
    ['what do I have on friday', '[{"do":"ask","about":"day","date":"2026-12-18"}]'],
    ['what do I have today', '[{"do":"ask","about":"day","date":"2026-12-17"}]'],
    ['what do I have to do tomorrow', '[{"do":"ask","about":"tasks","date":"2026-12-18"}]'],
    ['when will I finish?', '[{"do":"ask","about":"time"}]'],
    ['open budget', '[{"do":"open","view":"budget"}]'],
    ["I'm up", '[{"do":"woke_up"}]'],
    ['help', '[{"do":"help"}]'],
    ['undo', '[{"do":"undo"}]'],
  ];
  cases.forEach(([msg, want]) => eq(JSON.stringify((P.quickParse(msg, ctx) || {}).actions), want, msg));
  eq(parse('buy milk'), 'null', 'a bare phrase is left for the AI (or offered as a task)');
  eq(JSON.stringify(P.quickParse('add soap to cleaning', ctx).actions), '[{"do":"add_task","text":"soap","list":"cleaning","full":"soap to cleaning"}]', '“to X” with no list X: kept as maybe a list (the reply asks)');
  eq(JSON.stringify(P.quickParse('add drive to work', ctx).actions), '[{"do":"add_task","text":"drive to work"}]', 'but “drive to work” is a task');
  eq(JSON.stringify(P.quickParse('add soap to groceries and then start productivity', ctx).actions), '[{"do":"add_task","text":"soap","list":"Groceries"},{"do":"timer","timer":"Productivity Timer","op":"start"}]', 'two requests joined by “and then”');
  eq(JSON.stringify(P.quickParse('finished my stretch and spent 6 bucks on a smoothie', ctx).actions), '[{"do":"check_task","task":"stretch","done":true},{"do":"spend","amount":6,"title":"smoothie"}]', 'and by “and” before a command word');
  eq(parse('start laundry'), 'null', '“start” names a timer, or it isn’t a timer command');

  console.log('\n── 2b. What the microphone heard (assistheard.js), and names heard a little wrong ──');
  const H = await import(pathToFileURL(path.join(ROOT, 'js', 'assistheard.js')).href);
  const heardCases = [
    ['Spent twelve dollars on lunch.', 'spent $12 on lunch.', '[{"do":"spend","amount":12,"title":"lunch"}]'],
    ['Spent four dollars and fifty cents on coffee', 'spent $4.50 on coffee', '[{"do":"spend","amount":4.5,"title":"coffee"}]'],
    ['Dentist Tuesday three to four.', 'dentist Tuesday 3 to 4.', '[{"do":"add_event","title":"Dentist","date":"2026-12-22","start":"15:00","end":"16:00"}]'],
    ['Dentist Tuesday at three thirty p.m.', 'dentist Tuesday at 3:30 pm', '[{"do":"add_event","title":"Dentist","date":"2026-12-22","start":"15:30","end":null}]'],
    ['Standup tomorrow at nine fifteen.', 'standup tomorrow at 9:15.', '[{"do":"add_event","title":"Standup","date":"2026-12-18","start":"09:15","end":null}]'],
    ["Call mom at five o'clock", 'call mom at 5', '[{"do":"add_event","title":"Call mom","date":"2026-12-17","start":"17:00","end":null}]'],
    ['Meeting from two to three thirty pm', 'meeting from 2 to 3:30 pm', '[{"do":"add_event","title":"Meeting","date":"2026-12-17","start":"14:00","end":"15:30"}]'],
    ['Cardio takes thirty minutes.', 'cardio takes 30 minutes.', '[{"do":"set_estimate","task":"cardio","minutes":30}]'],
    ['Um, add milk to groceries.', 'add milk to groceries.', '[{"do":"add_task","text":"milk","list":"Groceries"}]'],
    ["Hey Focus, what's left today?", "what's left today?", '[{"do":"ask","about":"tasks","date":"2026-12-17"}]'],
    ['At milk to groceries.', 'add milk to groceries.', '[{"do":"add_task","text":"milk","list":"Groceries"}]'],
    ['Check of laundry.', 'check off laundry.', '[{"do":"check_task","task":"laundry","done":true}]'],
    ['On check gym.', 'uncheck gym.', '[{"do":"check_task","task":"gym","done":false}]'],
    ['Paws all timers.', 'pause all timers.', '[{"do":"timer","timer":"all","op":"pause"}]'],
    ['Pause old timers.', 'pause all timers.', '[{"do":"timer","timer":"all","op":"pause"}]'],
    ['Add eggs two groceries.', 'add eggs to groceries.', '[{"do":"add_task","text":"eggs","list":"Groceries"}]'],
    ['Add two eggs to groceries.', 'add 2 eggs to groceries.', '[{"do":"add_task","text":"2 eggs","list":"Groceries"}]'],
    ['Remind me too call mom tomorrow.', 'remind me to call mom tomorrow.', '[{"do":"add_task","text":"call mom","date":"2026-12-18"}]'],
    ['Doctor December twenty second at ten.', 'doctor December 22nd at 10.', '[{"do":"add_event","title":"Doctor","date":"2026-12-22","start":"10:00","end":null}]'],
    ['Spent a dollar on gum', 'spent $1 on gum', '[{"do":"spend","amount":1,"title":"gum"}]'],
    ['Meeting with Yusuf tomorrow at half past two.', 'meeting with Yusuf tomorrow at 2:30.', '[{"do":"add_event","title":"Meeting with Yusuf","date":"2026-12-18","start":"14:30","end":null}]'],
    ['Call the bank at quarter to five.', 'call the bank at 4:45.', '[{"do":"add_event","title":"Call the bank","date":"2026-12-17","start":"16:45","end":null}]'],
    ['Call grandma tomorrow at ten in the morning.', 'call grandma tomorrow at 10 am.', '[{"do":"add_event","title":"Call grandma","date":"2026-12-18","start":"10:00","end":null}]'],
    ['Gym at nine at night', 'gym at 9 pm', '[{"do":"add_event","title":"Gym","date":"2026-12-17","start":"21:00","end":null}]'],
  ];
  heardCases.forEach(([raw, clean, acts]) => {
    const got = H.heardClean(raw);
    eq(got, clean, `heard “${raw}” → “${clean}”`);
    eq(JSON.stringify((P.quickParse(got, ctx) || {}).actions), acts, `   and it runs`);
  });
  eq(H.heardClean('Pay rent on the twenty first.'), 'pay rent on the 21st.', 'an ordinal where it’s a date');
  eq(H.heardClean('Wait a second'), 'wait a second', 'but not “a second”');
  eq(H.heardClean('Add one hundred and twenty push ups to morning'), 'add 120 push ups to morning', 'one hundred and twenty → 120');
  eq(H.heardClean('[BLANK_AUDIO]'), '', 'a model’s note about silence is nothing');
  /* what Whisper writes for a cough or a knock (tests/voice-eval: 20 of 20 no-speech clips) */
  ok(['you', 'So,', 'Shh, shh, shh.', 'Shh, Shh, Shh, Shh, Shh, Shh,', 'Thank you.', "I'm going to do a little bit of a deep breath.", "I'm going to be doing a little bit of a math.",
    "I'm going to go to the hospital.", 'Hi, I’m Marcus.', 'Pfft!', 'S-S-S-S-S-S', 'And now,'].every(t => H.heardClean(t) === ''),
    'words Whisper makes up for a noise count as nothing heard (“you”, “So”, “Shh, shh”, “I’m going to do a little bit of a deep breath.”)');
  ok(H.heardClean("I'm going to the gym at 6") !== '' && H.heardClean('stop stop stop the timer') !== '' && H.heardClean('undo') === 'undo' && H.heardClean("Hey, I'm up") === "I'm up",
    'but real messages stay, short ones too (“hey, I’m up” isn’t a greeting with a name)');
  eq(H.heardClean('And now, add milk to groceries'), 'add milk to groceries', '“and now”, “sorry” and “oops” before a command go');
  const tctx = { ...ctx, lists: [...ctx.lists, { title: 'Deadlines' }], timers: ['Productivity Timer', 'Study', 'Work'] };
  /* What speech models really wrote, in the eval (tests/voice-eval/results.json) */
  const realCases = [
    ['Remind me to pick up Mateo at 3.30.', 'remind me to pick up Mateo at 3:30.', '[{"do":"add_event","title":"Pick up Mateo","date":"2026-12-17","start":"15:30","end":null}]', 'Whisper writes times with a dot'],
    ['Stand up tomorrow at 915', 'stand up tomorrow at 9:15', '[{"do":"add_event","title":"Stand up","date":"2026-12-18","start":"09:15","end":null}]', 'or with no colon at all'],
    ['Piano lesson tomorrow from 4.30 to 530', 'piano lesson tomorrow from 4:30 to 5:30', '[{"do":"add_event","title":"Piano lesson","date":"2026-12-18","start":"16:30","end":"17:30"}]', 'both ends of a range'],
    ['Spent 3.50 on lunch', 'spent 3.50 on lunch', '[{"do":"spend","amount":3.5,"title":"lunch"}]', 'but money stays money'],
    ['Spent 3.30 dollars at the store', 'spent $3.30 at the store', '[{"do":"spend","amount":3.3,"title":"store"}]', 'cents in dollars too'],
    ['Cardio takes 30 minutes.', 'cardio takes 30 minutes.', '[{"do":"set_estimate","task":"cardio","minutes":30}]', 'the capital the model gives the first word goes'],
    ["I'm up.", "I'm up.", '[{"do":"woke_up"}]', '“I” keeps its'],
    ['Add cardio today by day.', 'add cardio to day by day.', '[{"do":"add_task","text":"cardio"}]', '“today by day” is “to day by day”'],
    ['Add cardio day by day.', 'add cardio to day by day.', '[{"do":"add_task","text":"cardio"}]', 'and so is “day by day” with the “to” lost'],
    ['Add by a birthday card for Darnell.', 'add buy a birthday card for Darnell.', '[{"do":"add_task","text":"buy a birthday card for Darnell"}]', '“add by a …” is “buy”'],
    ['And buy a birthday card for Donnell.', 'add buy a birthday card for Donnell.', '[{"do":"add_task","text":"buy a birthday card for Donnell"}]', '“and buy …” is “add buy …”'],
    ['Ads submit the grant report to deadlines.', 'add submit the grant report to deadlines.', '[{"do":"add_task","text":"submit the grant report","list":"Deadlines"}]', '“ads” is “add”'],
    ['Add pick-up dry cleaning to errands.', 'add pick up dry cleaning to errands.', '[{"do":"add_task","text":"pick up dry cleaning","list":"Errands"}]', '“pick-up”/“pickup” is “pick up”'],
    ['Mark cardio is done.', 'mark cardio as done.', '[{"do":"check_task","task":"cardio","done":true}]', '“mark … is done”'],
    ['Marc Cardio was done.', 'mark Cardio as done.', '[{"do":"check_task","task":"Cardio","done":true}]', '“Marc … was done”'],
    ['Start the work time here.', 'start the work timer.', '[{"do":"timer","timer":"Work","op":"start"}]', '“the work time here” is the Work timer'],
    ['Reset the study time-o.', 'reset the study timer.', '[{"do":"timer","timer":"Study","op":"reset"}]', '“time-o” too'],
    ['Start studying.', 'start studying.', '[{"do":"timer","timer":"Study","op":"start"}]', '“studying” starts Study'],
    ['Pause old-timers', 'pause all timers', '[{"do":"timer","timer":"all","op":"pause"}]', '“old-timers” is all timers'],
    ['Stop all-timers', 'stop all timers', '[{"do":"timer","timer":"all","op":"pause"}]', 'and so is “all-timers”'],
    ['Add, submit the grant report to deadlines.', 'add submit the grant report to deadlines.', '[{"do":"add_task","text":"submit the grant report","list":"Deadlines"}]', 'a comma after “Add” goes'],
    ["Poor's work.", 'pause work.', '[{"do":"timer","timer":"Work","op":"pause"}]', '“Poor’s” is “pause”'],
    ['Jim tomorrow at 6 a.m.', 'gym tomorrow at 6 am', '[{"do":"add_event","title":"Gym","date":"2026-12-18","start":"06:00","end":null}]', '“Jim” before a day or time is the gym'],
    ['Lunch with Jim at noon', 'lunch with Jim at noon', '[{"do":"add_event","title":"Lunch with Jim","date":"2026-12-17","start":"12:00","end":null}]', 'but Jim the person stays'],
    ['Remind me to call Priya to-morrow.', 'remind me to call Priya tomorrow.', '[{"do":"add_task","text":"call Priya","date":"2026-12-18"}]', '“to-morrow”'],
    ['Dentist choose day three to four.', 'dentist Tuesday 3 to 4.', '[{"do":"add_event","title":"Dentist","date":"2026-12-22","start":"15:00","end":"16:00"}]', '“choose day” is Tuesday'],
    ['Dr. appointment Wednesday at 11.', 'doctor appointment Wednesday at 11.', '[{"do":"add_event","title":"Doctor appointment","date":"2026-12-23","start":"11:00","end":null}]', '“Dr. appointment”'],
    ['Undoed', 'undo', '[{"do":"undo"}]', '“Undoed” is undo'],
    ['And add milk to groceries.', 'add milk to groceries.', '[{"do":"add_task","text":"milk","list":"Groceries"}]', 'a leading “and” goes before a command (not “add add”)'],
    ['And by the way, add milk to groceries', 'add milk to groceries', '[{"do":"add_task","text":"milk","list":"Groceries"}]', 'and “by the way”'],
    ['And then start the study timer', 'start the study timer', '[{"do":"timer","timer":"Study","op":"start"}]', 'and “and then”'],
    ['and book flights to deadlines.', 'add book flights to deadlines.', '[{"do":"add_task","text":"book flights","list":"Deadlines"}]', 'but “and” with “to a list” after it was “add”'],
    ['Spent about 3.50 on lunch', 'spent about 3.50 on lunch', '[{"do":"spend","amount":3.5,"title":"lunch"}]', '“about 3.50”, spent, is money, not a time'],
    ['Pay rent at 3.30', 'pay rent at 3:30', '[{"do":"add_event","title":"Pay rent","date":"2026-12-17","start":"15:30","end":null}]', 'but “pay rent at 3.30” is a time'],
    ['Remind me to choose day for the party', 'remind me to choose day for the party', '[{"do":"add_task","text":"choose day for the party"}]', '“choose day” stays when it isn’t a day'],
    ['Jim Montgomery tomorrow at 3', 'jim Montgomery tomorrow at 3', '[{"do":"add_event","title":"Jim Montgomery","date":"2026-12-18","start":"15:00","end":null}]', 'and Jim with a surname is Jim'],
    /* from the v2 dev half (tests/voice-eval/v2) */
    ["Meeting with Yusuf tomorrow at half-past two.","meeting with Yusuf tomorrow at 2:30.","[{\"do\":\"add_event\",\"title\":\"Meeting with Yusuf\",\"date\":\"2026-12-18\",\"start\":\"14:30\",\"end\":null}]","“half-past two”"],
    ["Parent-Teacher Conference, Wednesday at 5.","parent Teacher Conference Wednesday at 5.","[{\"do\":\"add_event\",\"title\":\"Parent Teacher Conference\",\"date\":\"2026-12-23\",\"start\":\"17:00\",\"end\":null}]","a hyphen and a comma before the day"],
    ["Add expense, report to errands.","add expense report to errands.","[{\"do\":\"add_task\",\"text\":\"expense report\",\"list\":\"Errands\"}]","one comma in an add is a pause, not a list"],
    ["Add eggs, milk, and bread to groceries","add eggs, milk, and bread to groceries","[{\"do\":\"add_task\",\"text\":\"eggs\",\"list\":\"Groceries\"},{\"do\":\"add_task\",\"text\":\"milk\",\"list\":\"Groceries\"},{\"do\":\"add_task\",\"text\":\"bread\",\"list\":\"Groceries\"}]","but a list with “and” stays a list"],
    ["Pay Focus, add cereal to groceries.","add cereal to groceries.","[{\"do\":\"add_task\",\"text\":\"cereal\",\"list\":\"Groceries\"}]","“Pay Focus” is “hey Focus”"],
    ["Call with Rohan at 445s.","call with Rohan at 4:45.","[{\"do\":\"add_event\",\"title\":\"Call with Rohan\",\"date\":\"2026-12-17\",\"start\":\"16:45\",\"end\":null}]","a stray s on a time"],
    ["Stop Alzheimer's.","stop all timers.","[{\"do\":\"timer\",\"timer\":\"all\",\"op\":\"pause\"}]","“Stop Alzheimer’s” is stop all timers"],
    ["Stop all timings.","stop all timers.","[{\"do\":\"timer\",\"timer\":\"all\",\"op\":\"pause\"}]","and “all timings”"],
    ["Untek journal.","uncheck journal.","[{\"do\":\"check_task\",\"task\":\"journal\",\"done\":false}]","“Untek”, “Untack”: uncheck"],
    ["I finish the dishes","I finish the dishes","[{\"do\":\"check_task\",\"task\":\"dishes\",\"done\":true}]","“I finish …”"],
    ["Call grandma tomorrow and 10 in the morning.","call grandma tomorrow at 10 am.","[{\"do\":\"add_event\",\"title\":\"Call grandma\",\"date\":\"2026-12-18\",\"start\":\"10:00\",\"end\":null}]","“tomorrow and 10”: at"],
    ["Spent six fifty on coffee.","spent $6.50 on coffee.","[{\"do\":\"spend\",\"amount\":6.5,\"title\":\"coffee\"}]","“six fifty”, spent, is $6.50"],
    ["Spent a hundred and twenty dollars on groceries","spent $120 on groceries","[{\"do\":\"spend\",\"amount\":120,\"title\":\"groceries\"}]","“a hundred and twenty”"],
    ["For coffee beans on my groceries list.","put coffee beans on my groceries list.","[{\"do\":\"add_task\",\"text\":\"coffee beans\",\"list\":\"Groceries\"}]","“For … on my list” is “put”"],
  ];
  realCases.forEach(([raw, clean, acts, why]) => {
    const got = H.heardClean(raw);
    eq(got, clean, `${why}: “${raw}” → “${clean}”`);
    eq(JSON.stringify((P.quickParse(got, tctx) || {}).actions), acts, `   and it runs`);
  });
  eq(JSON.stringify(P.quickParse(H.heardClean('Start the steady timer.'), tctx).actions), '[{"do":"timer","timer":"Study","op":"start"}]', '“steady” heard for Study starts Study');
  ok(P.matchScore('grocery', 'Groceries') === 1, '“grocery” is Groceries');
  ok(P.matchScore('grocerys', 'Groceries') >= P.MATCH_MIN, '“grocerys” too');
  ok(P.matchScore('jim', 'Gym') >= P.MATCH_MIN, '“jim” heard for Gym');
  ok(P.matchScore('lawn dry', 'Laundry') >= P.MATCH_MIN, '“lawn dry” heard for Laundry');
  ok(P.matchScore('productive', 'Productivity Timer') >= P.MATCH_MIN, '“productive” for Productivity Timer');
  ok(P.matchScore('prod', 'Productivity Timer') >= P.MATCH_MIN, '“prod”, the start of it');
  ok(P.matchScore('cardio', 'Car wash') < P.MATCH_MIN, 'but “cardio” is not “Car wash” (it only starts like it)');
  ok(P.matchScore('eggs', 'Errands') < P.MATCH_MIN && P.matchScore('milk', 'Groceries') < P.MATCH_MIN, 'and unrelated words stay unrelated');
  ok(P.matchScore('studying', 'Study') >= 0.95 && P.matchScore('working', 'Work') >= 0.95, '“studying” is Study, “working” is Work');

  /* the words a speech model may be told about (assistvocab.js) */
  const VOC = await import(pathToFileURL(path.join(ROOT, 'js', 'assistvocab.js')).href);
  eq(VOC.namesIn(['call Priya', 'Lunch with Darnell', 'text Marcus about Friday', 'call Priya back', 'Dinner with Mom', 'Meeting with Yusuf']).join(), 'Priya,Yusuf,Marcus,Darnell',
    'names come from tasks and events: the people in them, most used first (not days, Mom or the first word)');
  eq(VOC.voicePrompt({ lists: ['Groceries', 'Errands'], timers: ['Study', 'groceries'], names: ['Priya'] }), 'groceries, errands, study, Priya.', 'the prompt: each known word once, in one line, lists and timers in lowercase (Whisper copies its style), names as written');
  eq(VOC.voicePrompt({ lists: ['AA Meetings'], names: [] }), 'AA meetings.', 'an acronym keeps its capitals');
  eq(VOC.voicePrompt({}), '', 'and nothing when nothing is known');
  ok(VOC.voicePrompt({ names: Array.from({ length: 200 }, (_, i) => 'Name' + i) }).length <= 362, 'it stays short');

  console.log('\n── 2c. What the speech models really wrote (tests/voice-eval: two runs, 729 spoken commands each) ──');
  const ectx = { now, lists: [{ title: 'Groceries' }, { title: 'Errands' }, { title: 'Deadlines' }, { title: 'Morning', daily: true }], timers: ['Productivity Timer', 'Study', 'Work'] };
  const eacts = s => (P.quickParse(s, ectx) || {}).actions || null;
  /* Each floor is a little under what the cleaner scores now (REPORT.md): a change that
   * makes spoken commands worse fails here. results-kokoro-js.json is the run the fixes
   * were written from; results.json, other recordings of the same commands, was held out. */
  const runs = [
    ['results-kokoro-js.json', 'whisper-small.en-q8', 'Accurate (Whisper small, processor)', 95.5],
    ['results-kokoro-js.json', 'moonshine-base-wasm', 'Fast (Moonshine base, processor)', 91.5],
    ['results.json', 'whisper-small.en-app-wasm', 'Accurate (Whisper small, processor), held-out run', 95],
    ['results.json', 'whisper-small.en-app-webgpu', 'Accurate (Whisper small, graphics chip), held-out run', 95],
    ['results.json', 'moonshine-base-wasm', 'Fast (Moonshine base, processor), held-out run', 89.5],
    /* v2: 100 newer commands, new names and voices, a reverberant room (900 clips each) */
    ['v2/results.json', 'whisper-small.en-app-wasm+prompt-names', 'v2: Accurate with the vocabulary prompt', 89.5],
    ['v2/results.json', 'whisper-small.en-app-wasm', 'v2: Accurate without it', 84.5],
    ['v2/results.json', 'moonshine-base-wasm', 'v2: Fast', 80],
  ];
  const evalRuns = {};
  for (const [file, model, label, floor] of runs) {
    const p = path.join(ROOT, 'tests', 'voice-eval', file);
    if (!fs.existsSync(p)) { ok(false, `tests/voice-eval/${file} is there`); continue; }
    const R = evalRuns[file] = evalRuns[file] || JSON.parse(fs.readFileSync(p, 'utf8'));
    const rctx = R.ctx ? (() => { const [y, mo, d, h, mi] = R.ctx.now.match(/\d+/g).map(Number); return { ...R.ctx, now: new Date(y, mo - 1, d, h, mi) }; })() : ectx;   // (v2 has its own lists)
    const racts = x => (P.quickParse(x, rctx) || {}).actions || null;
    const known = [...new Set(R.clips.filter(c => c.typed).flatMap(c => racts(c.typed) || []).filter(a => a.task).map(a => a.task))];
    /* as the app takes it: letter case aside, and a task found by its name the way assistdo.js finds one */
    const asApp = a => JSON.stringify(a && a.map(x => (x.task ? { ...x, task: (P.bestMatch(x.task, known, n => n) || { item: x.task }).item } : x))).toLowerCase();
    const textOf = r => (Array.isArray(r) ? r[0] : r && r.text) || '';     // [transcript, cleaned, right, secs] or { text }
    let n = 0, right = 0;
    for (const c of R.clips) {
      if (!c.typed || !c.models[model]) continue;
      n++;
      if (asApp(racts(H.heardClean(textOf(c.models[model])))) === asApp(racts(c.typed))) right++;
    }
    const pct = n ? 100 * right / n : 0;
    ok(n === (file.startsWith('v2/') ? 900 : 729) && pct >= floor, `${label}: ${pct.toFixed(1)}% of ${n} spoken commands do what was said (at least ${floor}%)`);
  }

  console.log('\n── 3. The panel ──');
  const deleted = [];
  const { w, d, errors } = await loadApp({ storage: BOOT, before: x => {
    x.HTMLElement.prototype.scrollIntoView = function () {};
    x.caches = { delete: async k => { deleted.push(k); return true; } };
  } });
  w.eval('isMobileLayout = () => false');
  w.eval(`(() => {
    const mk = (title, isDefault, names) => ({ id: nextTodoId(), title, color: '#22C55E', isDefault, activeDays: isDefault ? null : undefined, tasks: makeTasks(names) });
    todoLists = [mk('Groceries', false, ['bread']), mk('Morning', true, ['Stretch', 'Gym', 'Shower']), mk('Evening', true, ['Gym', 'Read'])];
    timers = [['Productivity Timer', 3600], ['Study', 1800]].map(([label, seconds], id) => ({ id, label, seconds, color: '#378ADD', running: false, startedAt: null, secondsAtStart: null }));
    TIMER_DEFAULTS = timers.map(t => ({ label: t.label, seconds: t.seconds, color: t.color }));
    renderTodos(); renderTimers(); saveToLocal();
  })()`);
  const panel = d.getElementById('assistPanel');
  const btn = d.getElementById('assistBtn');
  ok(btn && panel, 'a chat button in the toolbar, and its panel');
  ok(panel.hidden, 'closed to begin with');
  btn.click();
  ok(!panel.hidden && d.documentElement.classList.contains('assist-open'), 'the button opens it');
  eq(btn.getAttribute('aria-expanded'), 'true', 'and says so');
  ok(d.querySelectorAll('#assistLog [data-assist-example]').length >= 4, 'with examples to start from');
  eq(text(d.getElementById('assistMode')), 'Quick commands', 'reading messages with quick commands (Local AI is off)');
  d.querySelector('#assistLog [data-assist-example]').click();
  ok(d.getElementById('assistInput').value.length > 0, 'an example goes into the box, to change before sending');

  const lastBot = () => [...d.querySelectorAll('#assistLog .assist-msg.bot')].pop();
  async function send(msg) {
    const input = d.getElementById('assistInput');
    input.value = msg;
    d.getElementById('assistForm').requestSubmit();
    await until(() => !w.eval('assistBusy'));
    return lastBot();
  }
  const groceries = () => w.eval(`todoLists.find(l => l.title === 'Groceries').tasks.map(t => t.text).join(',')`);

  console.log('\n── 4. Tasks ──');
  let reply = await send('add milk and eggs to groceries');
  eq(groceries(), 'bread,milk,eggs', 'two tasks added to Groceries');
  ok(/Added “milk” to Groceries/.test(text(reply)) && /Added “eggs” to Groceries/.test(text(reply)), 'the reply says so, one line each');
  ok(d.querySelectorAll('#todoContainer-d .task-row, #todoContainer-d input').length > 0 && d.getElementById('todoContainer-d').innerHTML.includes('eggs'), 'and Lists shows them');
  eq(d.getElementById('assistInput').value, '', 'the box is empty again');
  reply.querySelector('[data-assist-undo]').click();
  eq(groceries(), 'bread', 'Undo takes both back out');
  ok(/Undone/.test(text(lastBot())), 'and the reply says Undone');

  reply = await send('remind me to call mom tomorrow');
  const tmr = w.eval(`(() => { const d = calToday(); d.setDate(d.getDate() + 1); return calDateKey(d); })()`);
  eq(w.eval(`JSON.stringify(dbdTasks.filter(t => t.text === 'call mom').map(t => t.due))`), JSON.stringify([tmr]), 'a task in Day by Day for tomorrow');
  ok(/Day by Day for tomorrow/.test(text(reply)), 'said where it went');

  reply = await send('add cereal and chips to snacks');
  ok(/no list called “snacks”/.test(text(reply)), 'a list that isn’t there: says so, once');
  const offers = [...reply.querySelectorAll('[data-assist-choice]')].map(b => b.textContent);
  ok(offers.some(l => /Make a “Snacks” list/.test(l)) && offers.some(l => /Add “cereal”, “chips” to Day by Day/.test(l)), 'and offers to make it, or Day by Day');
  reply.querySelector('[data-assist-choice]').click();
  await until(() => !w.eval('assistBusy'));
  eq(w.eval(`(todoLists.find(l => l.title === 'Snacks') || { tasks: [] }).tasks.map(t => t.text).join(',')`), 'cereal,chips', 'making it puts both in');
  lastBot().querySelector('[data-assist-undo]').click();
  ok(!w.eval(`todoLists.some(l => l.title === 'Snacks')`), 'and Undo takes the new list away again');
  reply = await send('add trip to paris');
  ok([...reply.querySelectorAll('[data-assist-choice]')].some(b => /Add “trip to paris” to Day by Day/.test(b.textContent)), 'when “to X” was part of the task, Day by Day gets all of it');

  reply = await send('add yoga to morning');
  ok(/Daily list/.test(text(reply)) && !w.eval(`todoLists.find(l => l.title === 'Morning').tasks.some(t => t.text === 'yoga')`), 'a Daily list is changed in Formats, not here');

  reply = await send('done gym');
  ok(w.eval(`todoLists.filter(l => l.isDefault).every(l => l.tasks.filter(t => t.text === 'Gym').every(t => t.done))`), '“done gym” checks Gym off (in both Daily lists: it’s one task)');
  ok(/Checked off “Gym”/.test(text(reply)), 'and says so');
  reply = await send('uncheck gym');
  ok(w.eval(`todoLists.filter(l => l.isDefault).every(l => l.tasks.filter(t => t.text === 'Gym').every(t => !t.done))`), '“uncheck gym” unchecks it');
  reply = await send('done gym');
  reply.querySelector('[data-assist-undo]').click();
  ok(w.eval(`!todoLists.find(l => l.title === 'Morning').tasks.find(t => t.text === 'Gym').done`), 'Undo unchecks it again');

  reply = await send('done xyzzy');
  ok(/couldn’t find|couldn't find/.test(text(reply)), 'a task that isn’t there: says so');

  await send('add milk to groceries');
  reply = await send('delete milk from groceries');
  ok(reply.querySelector('[data-assist-confirm]') && groceries().includes('milk'), 'deleting asks first');
  reply.querySelector('[data-assist-confirm]').click();
  await until(() => !w.eval('assistBusy'));
  eq(groceries(), 'bread', 'Delete deletes it');
  lastBot().querySelector('[data-assist-undo]').click();
  eq(groceries(), 'bread,milk', 'and Undo puts it back');
  reply = await send('delete milk');
  [...reply.querySelectorAll('button')].find(b => /Keep it/.test(b.textContent)).click();
  ok(groceries().includes('milk') && /Kept it/.test(text(lastBot())), 'Keep it keeps it');

  reply = await send('stretch takes 10 min');
  eq(w.eval(`todoLists.find(l => l.title === 'Morning').tasks.find(t => t.text === 'Stretch').est`), 10, 'a Daily task’s time');
  reply = await send('add morning to timers');
  ok(w.eval('taskTimesOn') && w.eval(`!!todoLists.find(l => l.title === 'Morning').timed`), 'a Daily list on Timers (Timed tasks turned on with it)');
  ok(/Turned on Timed tasks/.test(text(reply)) && /Put Morning on Timers/.test(text(reply)), 'said both');
  reply.querySelector('[data-assist-undo]').click();
  ok(!w.eval('taskTimesOn') && w.eval(`!todoLists.find(l => l.title === 'Morning').timed`), 'Undo takes both back');

  console.log('\n── 5. Calendar, money, timers, questions ──');
  reply = await send('dentist tomorrow 3 to 4');
  eq(w.eval(`JSON.stringify((calEvents['${tmr}'] || []).filter(e => e.title === 'Dentist').map(e => [e.start, e.end]))`), '[["15:00","16:00"]]', 'an event tomorrow, 3–4pm');
  ok(/to the calendar: Tomorrow, 3–4pm/.test(text(reply)), 'said when');
  reply.querySelector('[data-assist-undo]').click();
  eq(w.eval(`(calEvents['${tmr}'] || []).filter(e => e.title === 'Dentist').length`), 0, 'Undo removes it');
  reply = await send('dentist in 3 weeks at 3pm');
  ok(/holds the week it shows/.test(text(reply)) && w.eval(`dbdTasks.some(t => t.text === 'Dentist, 3–4pm')`), 'past the week the calendar keeps: a dated task with its time instead');
  reply = await send('schedule haircut tomorrow');
  ok(/What time/.test(text(reply)), 'an event with no time: asks what time');

  const purchases = () => w.eval(`JSON.stringify(budget.purchases.map(p => [p.title, p.amount]))`);
  reply = await send('spent $12.50 on lunch');
  ok(purchases().includes('["Lunch",12.5]'), 'a purchase in Budget');
  ok(/Logged \$12\.50 for Lunch/.test(text(reply)), 'with what’s left today');
  reply.querySelector('[data-assist-undo]').click();
  ok(!purchases().includes('Lunch'), 'Undo takes it out');

  reply = await send('start productivity');
  ok(w.eval(`timers.find(t => t.label === 'Productivity Timer').running`), 'starts a timer by its name');
  reply = await send('pause all timers');
  ok(w.eval(`timers.every(t => !t.running)`) && /Paused Productivity Timer/.test(text(reply)), 'pauses them all');

  reply = await send("what's left today?");
  ok(/Morning: Stretch, Gym, Shower/.test(text(reply)), 'what’s left today, from the lists themselves');
  reply = await send('what do I have today?');
  ok(/calendar|:\s*\d/i.test(text(reply)) && /Morning: Stretch, Gym, Shower/.test(text(reply)), '“what do I have today?”: the calendar and the tasks both');
  reply = await send('how much can I spend today?');
  ok(/\$/.test(text(reply)) && /Total balance/.test(text(reply)), 'the budget, from Budget’s numbers');
  reply = await send('when will I finish?');
  ok(/left on your timers/.test(text(reply)), 'the time left on the timers');
  reply = await send("I'm up");
  ok(w.eval('wokenUp') && /Woke up/.test(text(reply)), '“I’m up” checks Woke up');
  reply = await send('open budget');
  ok(w.eval('budgetDesktopOpen') && /Opened Budget/.test(text(reply)), 'opens a page');
  reply = await send('help');
  ok(/add milk and eggs to groceries/.test(text(reply)), 'help lists what it understands');

  reply = await send('add tea to groceries');
  reply = await send('undo');
  ok(!groceries().includes('tea') && /Undid/.test(text(reply)), '“undo” undoes the last thing');

  reply = await send('blorp the snorgle');
  ok(/didn’t catch that/.test(text(reply)), 'what it can’t read: says so');
  const choiceLabels = [...reply.querySelectorAll('[data-assist-choice]')].map(b => b.textContent);
  ok(choiceLabels.some(l => /Add “blorp the snorgle” to Day by Day/.test(l)), 'offers to add it as a task');
  ok(choiceLabels.some(l => /Settings → Assistant/.test(l)), 'and points to Local AI');
  reply.querySelector('[data-assist-choice]').click();
  await until(() => !w.eval('assistBusy'));
  ok(w.eval(`dbdTasks.some(t => t.text === 'blorp the snorgle')`), 'the offer adds it');

  console.log('\n── 6. Keys ──');
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(panel.hidden && !d.documentElement.classList.contains('assist-open'), 'Esc closes it');
  d.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: '/', bubbles: true }));
  ok(!panel.hidden, '/ opens it');
  w.assistantClose();
  const field = d.getElementById('dbdText-d');
  field.dispatchEvent(new w.KeyboardEvent('keydown', { key: '/', bubbles: true }));
  ok(panel.hidden, 'but not while typing in a field');

  console.log('\n── 7. Settings → Assistant ──');
  w.openSettings('assistant');
  ok(d.querySelector('[data-settings-section="assistant"].active'), 'Settings has an Assistant section');
  ok(d.querySelector('[data-settings-nav="assistant"]'), 'in the section list');
  const toggle = d.getElementById('assistAiToggle');
  ok(toggle && !toggle.checked, 'Local AI is off on a new device');
  eq(d.querySelectorAll('#assistAiSizes [data-assist-size]').length, 2, 'two sizes to choose from');
  ok(/Nothing has been downloaded/.test(text(d.getElementById('assistAiStatus'))), 'and nothing downloaded');
  ok(d.getElementById('assistAiRemoveBtn').hidden, 'so nothing to remove');

  console.log('\n── 8. Local AI (a stand-in engine) ──');
  let prompts = [];
  let reply1 = '{"actions":[{"do":"check_task","task":"stretch","done":true},{"do":"spend","amount":"$6","title":"smoothie"},{"do":"launch_rocket"}]}';
  let resolveLoad;
  w.aiLoader = (size, onProgress) => new Promise(res => {
    onProgress({ loaded: 300e6, total: 600e6 });
    resolveLoad = () => res({ device: 'webgpu', generate: async p => { prompts.push(p); return reply1; }, dispose: async () => {} });
  });
  toggle.click();
  ok(w.eval('aiPrefs.on'), 'the switch turns it on');
  ok(/50%/.test(text(d.getElementById('assistAiStatus'))), 'Settings shows the download’s progress');
  ok(JSON.parse(w.localStorage.getItem('focus-assistant')).on, 'kept on this device');
  resolveLoad();
  await until(() => w.eval('aiState') === 'ready');
  ok(/graphics chip/.test(text(d.getElementById('assistAiStatus'))), 'ready, on the graphics chip');
  w.closeModal('settingsModal');
  w.assistantOpen();
  eq(text(d.getElementById('assistMode')), 'Local AI', 'the panel says Local AI');

  reply = await send('knocked out my stretch already, also grabbed a smoothie for 6 bucks');
  eq(prompts.length, 1, 'a message the quick commands can’t read goes to the model');
  ok(prompts[0].includes('Groceries') && prompts[0].includes('Productivity Timer') && prompts[0].includes('knocked out my stretch already, also grabbed a smoothie for 6 bucks'), 'its prompt has the lists, the timers and the message');
  ok(prompts[0].includes('Thursday') || prompts[0].includes('Now:'), 'and today’s date');
  ok(prompts[0].endsWith('<|im_start|>assistant\n<think>\n\n</think>\n\n'), 'thinking off (Qwen’s chat format)');
  ok(w.eval(`todoLists.find(l => l.title === 'Morning').tasks.find(t => t.text === 'Stretch').done`), 'its first action ran (Stretch checked off)');
  ok(purchases().includes('["Smoothie",6]'), 'its second too ($6 smoothie)');
  ok(/read by Local AI/.test(text(reply)), 'the reply says the model read it');
  ok(!/launch/i.test(text(reply)), 'an action Focus doesn’t have is dropped');

  prompts = [];
  reply = await send('add rice to groceries');
  eq(prompts.length, 0, 'a plain quick command doesn’t wait for the model');
  ok(groceries().includes('rice'), 'and is done');
  reply = await send('uncheck stretch and spent $3 on gum');
  eq(prompts.length, 0, 'nor do two plain ones joined by “and”');
  ok(!w.eval(`todoLists.find(l => l.title === 'Morning').tasks.find(t => t.text === 'Stretch').done`) && purchases().includes('["Gum",3]'), 'both done');

  reply1 = 'Sure! Here you go: I think you want something.';
  reply = await send('do the thing with the stuff');
  ok(/didn’t catch that/.test(text(reply)), 'the model making nothing of it: says so');
  reply1 = '```json\n{"actions":[{"do":"add_task","text":"pick up the prescription","list":null,"date":"tomorrow"}]}\n```';
  reply = await send('after the dentist i should pick up the prescription tomorrow');
  ok(w.eval(`dbdTasks.some(t => t.text === 'pick up the prescription' && t.due === '${tmr}')`), 'JSON in a code block is read, and “tomorrow” is worked out by Focus');

  eq(JSON.stringify(w.aiNormalize({ actions: [{ do: 'timer', timer: 'all', op: 'stop' }, { do: 'ask', about: 'weather' }, { do: 'set_estimate', task: 'read', minutes: '20 min' }] })),
    '[{"do":"timer","timer":"all","op":"pause"},{"do":"set_estimate","task":"read","minutes":20}]', 'the model’s actions are checked and tidied');
  eq(JSON.stringify(w.aiJson('Here: {"a":1} hope that helps')), '{"a":1}', 'a JSON object inside other words is found');

  console.log('\n── 9. When the model can’t load ──');
  w.aiUnload();
  w.aiLoader = async () => { throw new Error('no WebGPU and no memory'); };
  reply = await send('grab soap at the store tomorrow');
  eq(w.eval('aiState'), 'error', 'a model that can’t load here');
  ok(/didn’t catch that/.test(text(reply)) && [...reply.querySelectorAll('[data-assist-choice]')].some(b => /Add “grab soap at the store” to Day by Day/.test(b.textContent)), 'leaves the quick commands: they offer it as a task');
  eq(text(d.getElementById('assistMode')), 'Quick commands · AI didn’t load', 'the panel says so');
  w.aiLoader = async () => { throw new Error('should not be called again'); };
  reply = await send('add soap to groceries and then start productivity');
  ok(groceries().includes('soap') && w.eval(`timers.find(t => t.label === 'Productivity Timer').running`), 'quick commands go on working, without trying to load it each time');
  w.aiLoader = async () => { throw new Error('no WebGPU and no memory'); };
  w.openSettings('assistant');
  ok(/couldn't load here: no WebGPU and no memory/.test(text(d.getElementById('assistAiStatus'))), 'Settings says why, and how to try again');
  ok(!d.getElementById('assistAiRemoveBtn').hidden, 'Remove the download is there');
  d.getElementById('assistAiRemoveBtn').click();
  await until(() => deleted.length > 0);
  eq(deleted.join(), 'focus-ai', 'it deletes the model’s cache');
  ok(!w.eval('aiPrefs.on') && !d.getElementById('assistAiToggle').checked, 'and turns Local AI off');

  console.log('\n── 10. Not in the overlay; offline cache kept ──');
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  ok(/html\.overlay-app \.assist-btn, html\.overlay-app \.assist-panel/.test(css), 'the desktop app’s overlay panel has no assistant');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  ok(/k !== AI_CACHE/.test(sw) && /const AI_CACHE\s*=\s*'focus-ai'/.test(sw), 'an update’s cache cleanup leaves the model (focus-ai) alone');
  ok(/@huggingface\/transformers@/.test(sw), 'Transformers.js is kept for offline once loaded');
  eq(w.eval('AI_CACHE'), 'focus-ai', 'the same cache name in assistai.js');
  ok(/transformers@\d+\.\d+\.\d+\//.test(w.eval('AI_LIB_URL')), 'a pinned Transformers.js version');

  eq(errors.length, 0, 'no uncaught errors');

  console.log('\n── 11. Voice (a stand-in microphone and speech model) ──');
  {
    const deletedV = [];
    const kept = new Map([
      ['https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/main/onnx/encoder_model.onnx', 1],
      ['https://huggingface.co/onnx-community/Qwen3.5-2B-ONNX-OPT/resolve/main/onnx/decoder_model_merged_q4.onnx', 1],
      ['https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js', 1],
    ]);
    const V = await loadApp({ storage: BOOT, before: x => {
      x.HTMLElement.prototype.scrollIntoView = function () {};
      Object.defineProperty(x.navigator, 'mediaDevices', { value: { getUserMedia: async () => { throw new Error('(a stand-in records instead)'); } }, configurable: true });
      x.AudioContext = function () {};
      x.caches = {
        delete: async k => { deletedV.push(k); return true; },
        open: async () => ({ keys: async () => [...kept.keys()].map(url => ({ url })), delete: async r => kept.delete(r.url) }),
      };
    } });
    const vw = V.w, vd = V.d;
    vw.eval('isMobileLayout = () => false');
    vw.eval(`todoLists = [{ id: nextTodoId(), title: 'Groceries', color: '#22C55E', isDefault: false, tasks: [] }]; renderTodos(); saveToLocal();`);
    const vGroceries = () => vw.eval(`todoLists.find(l => l.title === 'Groceries').tasks.map(t => t.text).join(',')`);
    const line = () => text(vd.getElementById('assistVoiceLine'));
    const mic = vd.getElementById('assistMicBtn');
    ok(mic && !mic.hidden, 'a microphone beside the box, where the browser can record');
    vw.assistantOpen();
    mic.click();
    const offer = [...vd.querySelectorAll('#assistLog .assist-msg.bot')].pop();
    ok(/downloads a small speech model once \(about 0\.15 GB\)/.test(text(offer)) && /never leaves/.test(text(offer)), 'voice off: the first press says what turning it on means');

    let heard = 'add milk to groceries';
    const lengths = [];
    vw.voiceLoader = async onProgress => {
      onProgress({ loaded: 50e6, total: 100e6 });
      return { device: 'webgpu', transcribe: async a => { lengths.push(a.length); return heard; }, dispose: async () => {} };
    };
    const recording = (result, extra = {}) => () => { const c = { stop() {}, cancel() {}, ...extra }; c.done = Promise.resolve(result); return c; };
    vw.voiceRecorder = recording({ audio: new Float32Array(32000), heard: true });
    offer.querySelector('[data-assist-choice]').click();
    await until(() => vw.eval('voiceState') === 'ready');
    ok(JSON.parse(vw.localStorage.getItem('focus-assistant-voice')).on, '“Turn on voice” turns it on, for this device');
    ok(/Voice is ready/.test(line()), 'the line over the box says when it’s ready');

    mic.click();
    await until(() => vGroceries().includes('milk'));
    eq(vGroceries(), 'milk', 'what you say is done, like a typed message');
    eq(lengths[0], 32000, 'the model is given the recording (16 kHz)');
    const mine = [...vd.querySelectorAll('#assistLog .assist-msg.me')].pop();
    ok(mine && mine.querySelector('.assist-spoken') && /add milk to groceries/.test(text(mine)), 'your message shows what was heard, with a small microphone');
    await until(() => !vw.eval('assistBusy'));

    vw.voiceRecorder = recording({ audio: new Float32Array(0), heard: false });
    mic.click();
    await until(() => /didn’t hear anything/.test(line()));
    ok(/didn’t hear anything/.test(line()), 'nothing said: says so');
    vw.voiceRecorder = () => ({ stop() {}, cancel() {}, done: Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })) });
    mic.click();
    await until(() => /isn’t allowed to use the microphone/.test(line()));
    ok(/isn’t allowed to use the microphone/.test(line()), 'the microphone not allowed: says how to allow it');
    heard = '';
    vw.voiceRecorder = recording({ audio: new Float32Array(16000), heard: true });
    mic.click();
    await until(() => /couldn’t make out the words/.test(line()));
    ok(/couldn’t make out the words/.test(line()), 'words it couldn’t make out: says so, and sends nothing');

    heard = 'add eggs to groceries';
    let finish, stopped = false, canceled = false;
    let soundIn = null;
    const live = (opts = {}) => {
      soundIn = () => opts.onStart && opts.onStart();
      const c = { stop() { stopped = true; finish({ audio: new Float32Array(24000), heard: true }); }, cancel() { canceled = true; finish({ audio: new Float32Array(0), heard: false, canceled: true }); } };
      c.done = new Promise(r => { finish = r; });
      return c;
    };
    vw.voiceRecorder = live;
    mic.click();
    await sleep(20);
    ok(!mic.classList.contains('listening') && mic.classList.contains('starting') && /Starting the microphone/.test(line()), 'until sound comes in: “Starting the microphone…”, not red (words said now would be lost)');
    soundIn();
    ok(mic.classList.contains('listening') && mic.getAttribute('aria-pressed') === 'true', 'listening: the microphone turns red');
    ok(/Listening/.test(line()), 'and the line says it’s listening');
    mic.click();
    await until(() => vGroceries().includes('eggs'));
    ok(stopped && vGroceries() === 'milk,eggs', 'pressing it again stops, and what was said is done');
    await until(() => !vw.eval('assistBusy'));
    vw.voiceRecorder = live;
    mic.click();
    await sleep(20);
    vd.dispatchEvent(new vw.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(30);
    ok(canceled && !vd.getElementById('assistPanel').hidden && !mic.classList.contains('listening'), 'Esc stops listening and throws it away; the panel stays');
    eq(vGroceries(), 'milk,eggs', 'nothing sent');

    vw.openSettings('assistant');
    ok(vd.getElementById('assistVoiceToggle').checked, 'Settings → Assistant has voice on');
    ok(/Ready: Fast\. Runs on this device's graphics chip/.test(text(vd.getElementById('assistVoiceStatusS'))), 'ready (Fast), on the graphics chip');
    const sizeBtns = [...vd.querySelectorAll('#assistVoiceSizes [data-voice-size]')];
    eq(sizeBtns.map(b => b.dataset.voiceSize).join(), 'fast,accurate', 'two speech models to choose from: Fast and Accurate');
    ok(sizeBtns[0].classList.contains('active'), 'Fast is the one in use');
    const askedFor = [];
    vw.voiceLoader = async (onProgress, size) => { askedFor.push(size); return { device: 'webgpu', transcribe: async () => heard, dispose: async () => {} }; };
    sizeBtns[1].click();
    await until(() => askedFor.length && vw.eval('voiceState') === 'ready');
    eq(askedFor.join(), 'accurate', 'choosing Accurate loads Whisper small instead');
    eq(JSON.parse(vw.localStorage.getItem('focus-assistant-voice')).size, 'accurate', 'kept for this device');
    ok(/Ready: Accurate/.test(text(vd.getElementById('assistVoiceStatusS'))), 'and Settings says which is ready');
    eq(vw.eval('VOICE_MODELS.accurate.id'), 'onnx-community/whisper-small.en', 'Accurate is Whisper small (English)');
    vw.eval('aiPrefs.on = true');                          // Local AI in use too: its engine must stay
    vd.getElementById('assistVoiceRemoveBtn').click();
    await until(() => !vw.eval('voicePrefs.on'));
    await sleep(20);
    ok(!kept.has('https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/main/onnx/encoder_model.onnx'), 'Remove the voice download deletes the speech model');
    ok(kept.size === 2 && !deletedV.length, 'and leaves the Local AI model and the engine alone');
    ok(!vd.getElementById('assistVoiceToggle').checked && /Nothing has been downloaded/.test(text(vd.getElementById('assistVoiceStatusS'))), 'voice is off again');

    vw.voiceSetOn(true);
    await until(() => vw.eval('voiceState') === 'ready');
    heard = 'Spent twelve dollars on lunch.';
    vw.voiceRecorder = recording({ audio: new Float32Array(16000).fill(0.1), heard: true });
    let given = null;
    vw.voiceLoader = async () => ({ device: 'wasm', transcribe: async a => { given = a; return heard; }, dispose: async () => {} });
    vw.voiceUnload();
    mic.click();
    await until(() => vw.eval(`budget.purchases.some(p => p.title === 'Lunch')`));
    ok(vw.eval(`budget.purchases.some(p => p.title === 'Lunch' && p.amount === 12)`), '“twelve dollars”, said, logs $12');
    const said = [...vd.querySelectorAll('#assistLog .assist-msg.me')].pop();
    ok(/spent \$12 on lunch/.test(text(said)) && said.getAttribute('title') === 'Heard: Spent twelve dollars on lunch.', 'the message shows it tidied, with what was heard on it');
    ok(given && Math.abs(given[100] - 0.9) < 1e-6, 'a quiet recording is raised to a steady level before the model hears it');
    eq(vw.voiceLevel(new Float32Array([0.6, -0.7])).join(), new Float32Array([0.6, -0.7]).join(), 'a recording loud enough is left as it is');
    ok(Math.abs(vw.voiceLevel(new Float32Array([0.01]))[0] - 0.2) < 1e-6, 'and a very faint one is raised at most 20 times (not all its noise up to full)');
    await until(() => !vw.eval('assistBusy'));

    vw.eval(`todoLists[0].tasks.push({ id: nextTodoId(), text: 'call Priya', done: false }, { id: nextTodoId(), text: 'Lunch with Darnell', done: false })`);
    let hint = null;
    vw.voiceLoader = async () => ({ device: 'wasm', transcribe: async (a, p) => { hint = p; return 'add tea to groceries'; }, dispose: async () => {} });
    vw.voiceUnload();
    mic.click();
    await until(() => hint !== null);
    ok(/groceries/.test(hint) && /Priya/.test(hint) && /Darnell/.test(hint), 'the model is offered the words you use: list names and the people in your tasks');
    await until(() => !vw.eval('assistBusy'));

    /* deciding when you speak (voiceGate), on made-up sound: a syllable train at a voice's level, room noise */
    let seed = 7;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
    const speech = (secs, lvl) => Float32Array.from({ length: Math.round(secs * 48000) }, (_, i) => {
      const t = i / 48000, on = (t % 1) < 0.85 && (t % 0.25) < 0.18;
      return on ? lvl * 1.6 * Math.sin(Math.PI * (t % 0.25) / 0.18) * Math.sin(2 * Math.PI * 150 * t) : 0;
    });
    const room = (secs, lvl) => Float32Array.from({ length: Math.round(secs * 48000) }, () => rnd() * lvl * 3.46);
    const cat = (...xs) => { const o = new Float32Array(xs.reduce((a, x) => a + x.length, 0)); let p = 0; xs.forEach(x => { o.set(x, p); p += x.length; }); return o; };
    const run = (audio, byHand = false) => {
      const g = vw.voiceGate(48000);
      let t = 0, stopAt = null;
      for (let o = 0; o < audio.length && stopAt === null; o += 2048) { const c = audio.subarray(o, o + 2048); t += c.length / 48000; if (g.push(c).stop) stopAt = t; }
      return { ...g.result(byHand), stopAt };
    };
    let gr = run(cat(speech(1.6, 0.1), room(3, 0.003)));
    ok(gr.heard && gr.from === 0 && gr.stopAt > 2.5 && gr.stopAt < 3.5, 'talking the instant the microphone opens is heard (it used to be taken for the room, and dropped), and it stops after you do');
    gr = run(cat(room(0.6, 0.003), speech(1.6, 0.1), room(3, 0.003)));
    ok(gr.heard && gr.from / 48000 > 0.1 && gr.from / 48000 < 0.6, 'after a pause too, kept from a third of a second before the first word');
    gr = run(cat(speech(1.6, 0.025), room(3, 0.002)));
    ok(gr.heard, 'a soft voice, at once');
    gr = run(cat(room(0.5, 0.02), speech(1.6, 0.12), room(3, 0.02)));
    ok(gr.heard && gr.stopAt < 4, 'a noisy room: the voice above it is heard, and it still stops');
    gr = run(room(8, 0.003));
    ok(!gr.heard && Math.abs(gr.stopAt - 7) < 0.1, 'no words: not heard, and it gives up after 7 seconds');
    ok(run(cat(room(0.5, 0.003), room(0.08, 0.15), room(1, 0.003)), true).heard && !run(room(2, 0.003), true).heard,
      'stopped by hand with a sound in it, it goes to the model (which writes nothing for a noise); with nothing, it doesn’t');

    const r = await vw.voiceResample(new Float32Array(48000).fill(0.5), 48000);
    ok(r.length === 16000 && Math.abs(r[8000] - 0.5) < 1e-6, 'a 48 kHz recording comes down to 16 kHz (the way without Web Audio)');

    /* The model a device starts with, before anyone chooses (tests/voice-eval measured both) */
    const startsWith = (saved, mobile) => {
      vw.eval(`isMobileLayout = () => ${mobile}`);
      if (saved) vw.localStorage.setItem('focus-assistant-voice', JSON.stringify(saved));
      else vw.localStorage.removeItem('focus-assistant-voice');
      return vw.voiceLoadPrefs().size;
    };
    eq(startsWith(null, false), 'accurate', 'a computer starts with Accurate');
    eq(startsWith(null, true), 'fast', 'a phone with Fast');
    eq(startsWith({ on: true, ready: true }, false), 'fast', 'a computer that downloaded Fast before keeps it (nothing big downloads by surprise)');
    eq(startsWith({ on: true, ready: 'fast' }, false), 'fast', '…however that was saved');
    eq(startsWith({ on: true, size: 'fast', ready: '' }, false), 'fast', 'and a choice stays a choice');
    startsWith(null, false);
    mic.click();
    const offerA = [...vd.querySelectorAll('#assistLog .assist-msg.bot')].pop();
    ok(/downloads an accurate speech model once \(up to 0\.6 GB\)/.test(text(offerA)) && /a smaller, quicker one/.test(text(offerA)), 'on a computer the offer is for Accurate, and says how big it is');
    eq(V.errors.length, 0, 'no uncaught errors');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
