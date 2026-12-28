// The voice assistant's brain: turns a spoken (or typed) sentence into an action and a short reply.
// Runs entirely on the device with plain rules; nothing here talks to a server.
// ctx (built in app.js) reads and changes the dashboard. handle(text) returns { say, ask, off, opened }:
// say is the reply, ask means it is waiting for an answer, off means stop hands-free listening,
// opened means it opened a part of the dashboard.
import { parseQuickAdd } from './quickadd.js';
import { addDays, isoDate } from './classifier.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUMS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, 'forty-five': 45, 'forty five': 45 };
const NUM = `\\d+|${Object.keys(NUMS).sort((a, b) => b.length - a.length).join('|')}`;
const toNum = (w) => +w || NUMS[w.toLowerCase()];
const pad = (n) => String(n).padStart(2, '0');
const to12 = (d) => { const h = d.getHours(); return `${h % 12 || 12}:${pad(d.getMinutes())}${h < 12 ? 'am' : 'pm'}`; };

// ---------- the name it answers to ----------
export const DEFAULT_NAME = 'Dashboard';
// Tidies what the user typed or said: "hey violet!" -> "Violet".
export const cleanName = (v) => String(v || '').replace(/^\s*(?:hey|hi|okay|ok)\s+/i, '').replace(/[^\p{L}\p{N}' -]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim()
  .replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) || DEFAULT_NAME;

// Why a name may work badly, or '' when it should be fine.
export function nameWarning(name) {
  const n = name.toLowerCase();
  if (/^(siri|google|alexa|cortana|copilot|bixby|gemini)$/.test(n)) return `“Hey ${name}” may also wake your phone or speaker. A different name is safer.`;
  if (/^(there|you|guys|man|dude|everyone|everybody|babe|mom|dad|buddy|girl|what|now|so|all)$/.test(n)) return `People often say “hey ${n}”, so this will go off by accident. A less common name works better.`;
  if (/\d/.test(n)) return 'Numbers are often written down differently from how you type them. A name made of words works better.';
  const beats = (n.replace(/e\b/g, '').match(/[aeiouy]+/g) || []).length;
  if (n.replace(/[^\p{L}]/gu, '').length < 4 || beats < 2) return `“${name}” is short, so it’s easy to mishear. Names with two or three beats, like Violet or Marigold, work better.`;
  if (n.split(' ').length > 2) return 'Long names are harder to catch in one go. One or two words work better.';
  return '';
}

// Spellings that sound the same compare equal: Sara and Sarah, Katherine and Catherine.
const sound = (w) => w.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/z/g, 's')
  .replace(/h/g, '').replace(/ie|ey|ee|ea|y/g, 'i').replace(/(.)\1+/g, '$1').replace(/(..)e$/, '$1');
const SOUNDS_LIKE = { dashboard: ['dashbored', 'dashboards'] };

// "Hey Violet, ..." -> what follows it, or null when the phrase isn't there.
// "Hey" is required, so using the name in a normal conversation doesn't set it off.
export function afterWake(text, name = DEFAULT_NAME) {
  const want = [name, ...(SOUNDS_LIKE[name.toLowerCase()] || [])].map((x) => sound(x) || x.toLowerCase().replace(/\s/g, ''));
  const size = name.split(/[\s-]+/).length;
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:hey|hay|hi|hello|okay|ok)[\s,.!]+/giu)) {
    const from = m.index + m[0].length;
    const next = [...text.slice(from).matchAll(/[^\s,.!?-]+/g)].slice(0, size + 1); // the name may be heard as one word more
    for (let n = 1; n <= next.length; n++) {
      const heard = next.slice(0, n).map((x) => x[0]).join('');
      if (!want.includes(sound(heard) || heard.toLowerCase())) continue;
      const last = next[n - 1];
      return text.slice(from + last.index + last[0].length).replace(/^[\s,.!?-]+/, '').trim();
    }
  }
  return null;
}

// Rewrites the ways people say dates and times into the forms quick add understands.
export function parseSpoken(input, now = new Date()) {
  let t = ` ${input.replace(/[.!?]+$/, '')} `;
  let part = '';
  t = t.replace(/\b([ap])\.\s?m\b\.?/gi, '$1m');
  t = t.replace(/\b(?:in\s+)?(half an hour|an hour and a half)(?:\s+from now)?\b/i, (m, w) => (/^in|from now$/i.test(m.trim()) ? `in ${/^half/i.test(w) ? 30 : 90} minutes` : m));
  t = t.replace(new RegExp(`\\b(?:in\\s+(${NUM})\\s+(minute|min|hour|day|week)s?|(${NUM})\\s+(minute|min|hour|day|week)s?\\s+from now)\\b`, 'i'), (_, a, b, c, d) => {
    const n = toNum(a || c), unit = (b || d).toLowerCase();
    if (unit === 'day' || unit === 'week') return isoDate(addDays(now, n * (unit === 'week' ? 7 : 1)));
    const at = new Date(+now + n * (unit === 'hour' ? 36e5 : 6e4));
    return `${isoDate(at)} ${to12(at)}`;
  });
  t = t.replace(/\b(?:the\s+)?day after tomorrow\b/i, isoDate(addDays(now, 2)));
  t = t.replace(/\bnext week\b/i, isoDate(addDays(now, 7)));
  t = t.replace(new RegExp(`\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+of\\s+(${MONTHS.join('|')})\\b`, 'i'), '$2 $1');
  t = t.replace(new RegExp(`\\b(${MONTHS.join('|')})\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'), (_, m, d) => `${MONTHS.indexOf(m.toLowerCase()) + 1}/${d}`);
  t = t.replace(/\b(due|by|on)\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b/i, (_, w, d) => {
    const at = new Date(now.getFullYear(), now.getMonth() + (+d < now.getDate() ? 1 : 0), +d);
    return `${w} ${isoDate(at)}`;
  });
  t = t.replace(/\b(today|tomorrow|this|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\s+(morning|afternoon|evening|night)\b/i, (_, d, p) => { part = p.toLowerCase(); return /this/i.test(d) ? 'today' : d; });
  if (/\btonight\b/i.test(t)) part = 'night';
  t = t.replace(/\b(?:at\s+)?noon\b/i, 'at 12pm').replace(/\b(?:at\s+)?midnight\b/i, 'at 11:59pm');
  t = t.replace(new RegExp(`\\b(at|by)\\s+(${NUM})(?=\\s*(?:o'?clock|am|pm|today|tomorrow|tonight|on\\b|$))`, 'i'), (_, w, n) => `${w} ${toNum(n)}`);
  t = t.replace(/\s*o['’]?clock\b/i, '');
  // a time with no am or pm: pick the likely one
  t = t.replace(/\b(at|by)\s+(\d{1,2})(?::(\d{2}))?(?!\s?(?:am|pm)\b)(?![\d/:-])\b|()\b(\d{1,2}):(\d{2})(?!\s?(?:am|pm)\b)/i, (m, w, h1, m1, _x, h2, m2) => {
    const h = +(h1 || h2), min = m1 || m2 || '00';
    if (h < 1 || h > 12) return m;
    let pm = h === 12 || h < 7 || /afternoon|evening|night/.test(part);
    if (part === 'morning') pm = false;
    const otherDay = /\b(tomorrow|\d{4}-\d|\d{1,2}\/\d{1,2}|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/i.test(t);
    if (!pm && !part && !otherDay && (h % 12) * 60 + +min <= now.getHours() * 60 + now.getMinutes()) pm = true;
    return `at ${h}:${min}${pm ? 'pm' : 'am'}`;
  });
  t = t.replace(/[\s,]+(?:with\s+|as\s+)?(?:a\s+)?(high|low) priority\b/i, ' !$1').replace(/\b(high|low) priority\s+/i, '!$1 ');
  if (/\b(school|class|homework|assignment|essay|lab report|exam|quiz|problem set)\b/i.test(t)) t += '#school ';
  else if (/\b(for work|at work|meeting|client|timesheet)\b/i.test(t)) t += '#work ';
  const p = parseQuickAdd(t);
  p.title = p.title.replace(/^(?:to|that|about)\s+/i, '').replace(/[\s,]+(?:for|at|on|by|due)?$/i, '').trim();
  p.title = p.title.charAt(0).toUpperCase() + p.title.slice(1);
  p.part = part;
  return p;
}

const PART_TIME = { morning: '09:00', afternoon: '14:00', evening: '18:00', night: '20:00' };
const list = (items, max = 4) => {
  const s = items.slice(0, max);
  if (items.length > max) return `${s.join(', ')}, and ${items.length - max} more`;
  return s.length < 2 ? s.join('') : `${s.slice(0, -1).join(', ')}${s.length > 2 ? ',' : ''} and ${s[s.length - 1]}`;
};
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const YES = /^(yes|yeah|yep|yup|sure|do it|correct|ok|okay|please do)\b/i;
const CANCEL = /^(cancel|never ?mind|forget it|stop|no|nope|no thanks|nothing)\b/i;
const STOP_WORDS = new Set(['the', 'a', 'an', 'my', 'task', 'to', 'of', 'for', 'as', 'called', 'is', 'and']);
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !STOP_WORDS.has(w));

const PARTS = [[/\b(tasks?|to-?\s?do(?:s| list)?)\b/, 'tasks', 'your tasks'], [/\b(calendar|schedule)\b/, 'calendar', 'your calendar'], [/\b(e-?mails?|inbox|mail)\b/, 'inbox', 'your email'],
  [/\breminders?\b/, 'reminders', 'your reminders'], [/\b(financ\w*|money|bills?|investments?|spending|budget)\b/, 'finance', 'your finances'], [/\b(sync|connections?)\b/, 'sync', 'sync'], [/\b(today|overview|priorities)\b/, 'today', 'today']];
const COLORS = [[/purple/, 'purple', 'moody purple'], [/pink/, 'pink', 'vibrant pink'], [/red|orange/, 'ember', 'red and orange'], [/blue/, 'blue', 'calm blue'], [/gold|yellow|original|default/, 'golden', 'golden']];
const SPEND = [[/lunch|dinner|breakfast|pizza|coffee|food|restaurant|takeout/, 'food'], [/grocer/, 'groceries'], [/gas|uber|lyft|bus|train|parking/, 'transport'], [/movie|game|concert|bar/, 'fun'], [/book|tuition|class/, 'school'], [/doctor|medicine|pharmacy|gym/, 'health'], [/clothes|shoes|amazon/, 'shopping']];

export const HELP = 'You can say things like: add a task, essay draft due Friday. Remind me to call Mom at 5. What’s due today? What’s on my calendar tomorrow? Mark the essay done. Or, open my email.';

export function createAssistant(ctx) {
  let pending = null; // answers the question that was just asked
  let undo = null;

  const ask = (say, next) => { pending = next; return { say, ask: true }; };
  const dayName = (iso) => {
    const today = isoDate(ctx.now());
    if (iso === today) return 'today';
    if (iso === isoDate(addDays(ctx.now(), 1))) return 'tomorrow';
    const [y, m, d] = iso.split('-').map(Number);
    const at = new Date(y, m - 1, d);
    const far = (at - ctx.now()) / 864e5;
    return far > 0 && far < 6 ? `on ${DAYS[at.getDay()].replace(/^./, (c) => c.toUpperCase())}` : `on ${at.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`;
  };
  const timeOf = (iso, time) => ctx.time(new Date(`${iso}T${time}`));

  // Which day a question is about.
  function dayIn(t) {
    const now = ctx.now();
    if (/\bday after tomorrow\b/.test(t)) return isoDate(addDays(now, 2));
    if (/\btomorrow\b/.test(t)) return isoDate(addDays(now, 1));
    const i = DAYS.findIndex((d) => t.includes(d));
    if (i >= 0) return isoDate(addDays(now, (i - now.getDay() + 7) % 7));
    const p = parseSpoken(t, now);
    return p.due || isoDate(now);
  }

  function addTask(rest) {
    const p = parseSpoken(rest, ctx.now());
    if (!p.title) return ask('What should I call the task?', (a) => addTask(`${a} ${rest}`));
    if (!p.time && PART_TIME[p.part]) p.time = PART_TIME[p.part];
    undo = ctx.addTask(p);
    return { say: `Added ${p.title}${p.due ? `, due ${dayName(p.due)}${p.time ? ` at ${timeOf(p.due, p.time)}` : ''}` : ''}.` };
  }

  function addReminder(rest) {
    let repeat = 'none';
    rest = rest.replace(/\b(every ?day|daily|every weekday|on weekdays|every week|weekly|every month|monthly)\b/i, (w) => {
      repeat = /weekday/i.test(w) ? 'weekdays' : /week/i.test(w) ? 'weekly' : /month/i.test(w) ? 'monthly' : 'daily';
      return ' ';
    }).replace(new RegExp(`\\bevery (?=${DAYS.join('|')})`, 'i'), () => { repeat = 'weekly'; return 'on '; });
    const now = ctx.now();
    const p = parseSpoken(rest, now);
    if (!p.title) return ask('What should I remind you about?', (a) => addReminder(`${a} ${rest}`));
    const time = p.time || PART_TIME[p.part] || (p.due && p.due !== isoDate(now) ? '09:00' : '');
    if (!time) return ask(`When should I remind you${repeat === 'none' ? '' : ' each time'}?`, (a) => {
      const when = /^(?:\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)/i.test(a) ? `at ${a}` : a;
      const b = parseSpoken(when, ctx.now());
      if (!b.time && !b.part && !(b.due && b.due !== isoDate(ctx.now()))) return { say: 'I didn’t get a time, so I haven’t set that reminder. Try again with something like, remind me at 5.' };
      return addReminder(`${rest} ${when}`);
    });
    const day = p.due || isoDate(now);
    let at = new Date(`${day}T${time}`);
    if (at <= now && (repeat !== 'none' || !new RegExp(`today|tonight|\\d/\\d|${DAYS.join('|')}`, 'i').test(rest))) at = addDays(at, 1);
    if (at <= now) return { say: `${ctx.time(at)} today has already passed, so I haven’t set that one.` };
    undo = ctx.addReminder({ title: p.title, at, repeat });
    const every = { daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month' }[repeat];
    return { say: `Okay, I’ll remind you: ${p.title}, ${dayName(isoDate(at))} at ${ctx.time(at)}${every ? `, then ${every}` : ''}.` };
  }

  function addEvent(rest) {
    const p = parseSpoken(rest, ctx.now());
    if (!p.title) return ask('What’s the event called?', (a) => addEvent(`${a} ${rest}`));
    if (!p.due) return ask(`What day is ${p.title}?`, (a) => {
      if (!parseSpoken(a, ctx.now()).due) return { say: 'I didn’t get a day, so I haven’t added that event.' };
      return addEvent(`${rest} ${a}`);
    });
    const time = p.time || PART_TIME[p.part];
    undo = ctx.addEvent({ title: p.title, date: p.due, time });
    return { say: `${p.title} is on your calendar ${dayName(p.due)}${time ? ` at ${timeOf(p.due, time)}` : ', all day'}.` };
  }

  function complete(name) {
    const want = words(name);
    if (!want.length) return ask('Which task?', complete);
    const scored = ctx.tasks().filter((t) => !t.done).map((t) => {
      const has = words(t.title);
      const hit = want.filter((w) => has.some((h) => h === w || (w.length > 3 && (h.startsWith(w) || w.startsWith(h) && h.length > 3)))).length;
      return { t, score: hit / want.length, whole: hit === has.length };
    }).filter((x) => x.score > 0.5).sort((a, b) => b.score - a.score || b.whole - a.whole);
    if (!scored.length) return { say: `I couldn’t find an open task called ${name}.` };
    if (scored[1]?.score === scored[0].score && scored[1].whole === scored[0].whole) return ask(`I found ${list(scored.filter((x) => x.score === scored[0].score).map((x) => x.t.title))}. Which one?`, complete);
    const { t } = scored[0];
    // Tasks from other apps change there too, so check first.
    const app = ctx.sourceName(t);
    if (app) return ask(`Mark ${t.title} done in ${app}?`, (a) => { if (!YES.test(a)) return { say: 'Okay, I left it.' }; ctx.complete(t); return { say: `Finishing ${t.title} in ${app}.` }; });
    undo = ctx.complete(t);
    return { say: `Done. I checked off ${t.title}.` };
  }

  function dueSummary(t) {
    const now = ctx.now(), today = isoDate(now);
    const open = ctx.tasks().filter((x) => !x.done && x.due).sort((a, b) => (a.due + (a.time || '99')).localeCompare(b.due + (b.time || '99')));
    const late = open.filter((x) => x.due < today);
    if (/overdue|late\b|past due|missed/.test(t)) return { say: late.length ? `${many(late.length, 'overdue task')}: ${list(late.map((x) => x.title))}.` : 'Nothing is overdue.' };
    if (/week/.test(t)) {
      const end = isoDate(addDays(now, 7));
      const w = open.filter((x) => x.due >= today && x.due <= end);
      return { say: w.length ? `${many(w.length, 'task')} due in the next 7 days: ${list(w.map((x) => `${x.title} ${dayName(x.due)}`))}.` : 'Nothing is due in the next 7 days.' };
    }
    const day = dayIn(t);
    const due = open.filter((x) => x.due === day);
    const name = dayName(day);
    const more = day === today && late.length ? ` You also have ${many(late.length, 'overdue task')}.` : '';
    return { say: (due.length ? `${many(due.length, 'task')} due ${name}: ${list(due.map((x) => x.title + (x.time ? ` at ${timeOf(x.due, x.time)}` : '')))}.` : `Nothing is due ${name}.`) + more };
  }

  function calendar(t) {
    const day = dayIn(t), now = ctx.now();
    const evs = ctx.eventsOn(day).filter((e) => day !== isoDate(now) || e.allDay || new Date(e.end || e.start) > now);
    const left = day === isoDate(now) ? 'left ' : '';
    return { say: evs.length ? `${many(evs.length, 'event')} ${left}${dayName(day)}: ${list(evs.map((e) => (e.allDay ? `${e.title}, all day` : `${e.title} at ${ctx.time(e.start)}`)))}.${ctx.sample()}` : `Nothing ${left ? 'left ' : ''}on your calendar ${dayName(day)}.` };
  }

  function emails() {
    const a = ctx.emails().filter((e) => e.category === 'action');
    return { say: a.length ? `${many(a.length, 'email needs', 'emails need')} action: ${list(a.map((e) => `${e.subject}, from ${e.sender}`), 3)}.${ctx.sample()}` : `No emails need action.${ctx.sample()}` };
  }

  function briefing() {
    const now = ctx.now(), today = isoDate(now);
    const evs = ctx.eventsOn(today).filter((e) => !e.allDay && new Date(e.start) > now);
    const open = ctx.tasks().filter((t) => !t.done && t.due);
    const due = open.filter((t) => t.due === today), late = open.filter((t) => t.due < today);
    const mail = ctx.emails().filter((e) => e.category === 'action').length;
    const bits = [
      evs.length ? `You have ${many(evs.length, 'event')} left today, starting with ${evs[0].title} at ${ctx.time(evs[0].start)}.` : 'Your calendar is clear for the rest of today.',
      due.length ? `${many(due.length, 'task')} due today: ${list(due.map((t) => t.title), 3)}.` : 'Nothing is due today.',
      late.length ? `${many(late.length, 'task is', 'tasks are')} overdue.` : '',
      mail ? `${many(mail, 'email needs', 'emails need')} action.` : '',
    ];
    return { say: bits.filter(Boolean).join(' ') + ctx.sample() };
  }

  function money(t) {
    if (ctx.moneyHidden()) return { say: 'Your amounts are hidden, so I won’t say them out loud. Turn them back on in Finances first.' };
    if (/net worth/.test(t)) return { say: `Your net worth is ${ctx.netWorth()}.` };
    const s = ctx.spending();
    return { say: `You’ve spent ${s.total} this month.${s.left ? ` You have ${s.left} left in your budget.` : ''}` };
  }

  function run(raw) {
    let t = raw.replace(/^(?:(?:please|can you|could you|would you|will you|i want to|i'd like to|i would like to|let's|um|uh|so)[\s,]+)+/i, '').replace(/[\s,]+please[.!?]*$/i, '').trim();
    const low = t.toLowerCase().replace(/[’]/g, "'").replace(/[.!?]+$/, '');
    let m;

    if (/^(stop listening|go to sleep|turn off (?:the )?(?:mic|microphone|hands.?free|voice))/.test(low)) return { say: 'Okay, hands-free is off. Tap the flower when you need me.', off: true };
    if (CANCEL.test(low)) return { say: 'Okay.' };
    if (/^undo\b|^take that back/.test(low)) { if (!undo) return { say: 'There’s nothing to undo.' }; undo(); undo = null; return { say: 'Undone.' }; }
    if (/^(help|what can (you|i) (do|say))/.test(low)) return { say: HELP };
    if (/^(thanks|thank you)/.test(low)) return { say: 'You’re welcome.' };

    if (/^what('s| is) your name|^who are you/.test(low)) return { say: `I’m ${ctx.name()}. You can change that by saying, call yourself, and then a name.` };
    if ((m = t.match(/^(?:call yourself|change your name to|your (?:new )?name is(?: now)?|i(?:'ll| will|'m going to| want to) call you)\s+(.+)$/i))) {
      const name = cleanName(m[1]);
      ctx.rename(name);
      return { say: `Okay, call me ${name}. ${nameWarning(name)}`.trim() };
    }

    // adding things
    if ((m = t.match(/^(?:set|create|make|add)\s+(?:me\s+)?(?:a\s+|another\s+)?(?:new\s+)?reminder\b[\s,:]*(?:to|for|about|that says)?\s*(.*)$/i))) return addReminder(m[1]);
    if ((m = t.match(/^remind me\b[\s,]*(.*)$/i))) return addReminder(m[1]);
    if ((m = t.match(/^(?:add|put|schedule|create|make)\s+(?:an?\s+)?(?:new\s+)?(?:calendar\s+)?(?:event|appointment)\b[\s,:]*(?:called|for|to)?\s*(.*)$/i))) return addEvent(m[1]);
    if ((m = t.match(/^(?:add|put)\s+(.+?)\s+(?:to|on|in|into)\s+(?:my\s+|the\s+)?(?:calendar|schedule)\b\s*(.*)$/i))) return addEvent(`${m[1]} ${m[2]}`);
    if ((m = t.match(/^schedule\s+(?:an?\s+)?(.+)$/i))) return addEvent(m[1]);
    if ((m = t.match(/^(?:add|create|make|new)\s+(?:an?\s+|another\s+)?(?:new\s+)?(high priority |low priority )?(?:task|to-?\s?do|assignment)\b[\s,:]*(?:called|to|for|that says)?\s*(.*)$/i))) return addTask(`${m[1] || ''}${m[2]}`);
    if ((m = t.match(/^(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+|the\s+)?(?:tasks?(?: list)?|to-?\s?do(?:s| list)?|list)\b\s*(.*)$/i))) return addTask(`${m[1]} ${m[2]}`);
    if ((m = t.match(/^(?:i|we) spent\s+\$?([\d,]+(?:\.\d+)?)\s*(?:dollars|bucks)?(?:\s+(?:on|for|at)\s+(.*))?$/i))) {
      const amount = +m[1].replace(/,/g, ''), note = (m[2] || '').replace(/[.!?]+$/, '');
      if (!amount) return { say: 'How much was that? Try, I spent 12 dollars on lunch.' };
      undo = ctx.addSpend({ amount, note: note.charAt(0).toUpperCase() + note.slice(1), category: (SPEND.find(([re]) => re.test(note.toLowerCase())) || [0, 'other'])[1] });
      return { say: `Logged ${amount % 1 ? `$${amount.toFixed(2)}` : `$${amount}`}${note ? ` for ${note}` : ''}.` };
    }

    // finishing things
    if ((m = t.match(/^(?:mark|check|tick|cross)\s+(?:off\s+)?(.+?)(?:\s+(?:as\s+)?(?:done|complete|completed|finished)|\s+off(?:\s+my list)?)?[.!]*$/i))) return complete(m[1]);
    if ((m = t.match(/^(?:complete|finish|(?:i(?:'ve| have)?\s+)?(?:finished|completed|did|done with))\s+(.+?)[.!]*$/i))) return complete(m[1]);
    if (/^(delete|remove|erase|clear)\b/.test(low)) return { say: 'I can’t delete things by voice, in case I mishear you. I can mark a task done, though.' };

    // looks
    if (/\b(colou?rs?|palette|theme)\b/.test(low) || /^(turn|make|go|switch)\b.*\b(purple|pink|blue|golden?)\b/.test(low)) {
      const c = COLORS.find(([re]) => re.test(low));
      if (!c) return { say: 'I have golden, purple, pink, red and orange, and blue. Which one?' };
      ctx.palette(c[1]);
      return { say: `Switched to ${c[2]}.` };
    }

    // moving around
    if (/^(close|go back|go home|show the whole flower|back)\b/.test(low)) { ctx.close(); return { say: 'Closed.' }; }
    if ((m = low.match(/^(?:open|show(?: me)?|go to|pull up|bring up)\s+(.*)$/))) {
      const p = PARTS.find(([re]) => re.test(m[1]));
      if (p) { ctx.open(p[1]); return { say: `Here’s ${p[2]}.`, opened: true }; }
    }

    // questions
    if (/\bwhat time is it\b|\bwhat's the time\b/.test(low)) return { say: `It’s ${ctx.time(ctx.now())}.` };
    if (/\bwhat('s| is) (the date|today's date)\b|\bwhat day is it\b/.test(low)) return { say: `It’s ${ctx.now().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}.` };
    if (/\bnet worth\b|\bspent\b|\bspending\b|\bbudget\b/.test(low)) return money(low);
    if (/\bbills?\b/.test(low)) {
      const b = ctx.bills();
      return { say: b.length ? `${many(b.length, 'bill')} due in the next week: ${list(b.map((x) => `${x.name} ${x.days < 0 ? 'overdue' : dayName(isoDate(x.due))}`))}.` : 'No bills are due in the next week.' };
    }
    if (/\breminders?\b/.test(low)) {
      const r = ctx.reminders();
      return { say: r.length ? `${many(r.length, 'reminder')} coming up: ${list(r.map((x) => `${x.title} ${dayName(isoDate(new Date(x.at)))} at ${ctx.time(x.at)}`), 3)}.` : 'You have no reminders set.' };
    }
    if (/\b(e-?mails?|inbox)\b/.test(low)) return emails();
    if (/\b(due|overdue|tasks?|to-?do|assignments?|homework)\b/.test(low)) return dueSummary(low);
    if (/\b(how|what)\b.*\b(day|today) (look|looking|like)|\bbrief(ing)?\b|\bcatch me up\b|^good (morning|afternoon|evening)|\bwhat('s| is) (up|happening|going on)\b/.test(low)) return briefing();
    if (/\bwhat('s| is) next\b|\bnext (event|meeting|class)\b/.test(low)) {
      const e = ctx.nextEvent();
      return { say: e ? `Next is ${e.title}, ${dayName(isoDate(new Date(e.start)))} at ${ctx.time(e.start)}.${ctx.sample()}` : 'Nothing is coming up on your calendar.' };
    }
    if (/\b(calendar|schedule|events?|plans?|meetings?)\b/.test(low) || /^(what|do i have|am i|anything)\b.*\b(today|tomorrow|tonight|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.test(low)) return calendar(low);
    return null;
  }

  return {
    handle(raw) {
      const text = (afterWake(raw, ctx.name()) ?? raw).trim();
      if (!text) return ask('Yes?', () => null);
      if (pending) {
        const next = pending;
        pending = null;
        if (CANCEL.test(text) && !/^no\w/i.test(text)) return { say: 'Okay, never mind.' };
        // A whole new request replaces the question.
        const fresh = /^(add|remind|what|open|show|set|schedule|mark|undo|help|how)\b/i.test(text) ? run(text) : null;
        const r = fresh || next(text);
        if (r) return r;
      }
      return run(text) || { say: `I heard “${text}”, but I don’t know how to do that yet. Say help to hear what I can do.` };
    },
    get waiting() { return !!pending; },
    reset() { pending = null; },
  };
}
