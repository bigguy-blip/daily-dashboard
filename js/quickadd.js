// "Essay draft fri 5pm !high #school" -> structured task
import { addDays, isoDate } from './classifier.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const CATS = { school: 'assignment', class: 'assignment', assignment: 'assignment', hw: 'assignment',
  work: 'work', job: 'work', personal: 'personal', home: 'personal' };

export function parseQuickAdd(input) {
  let text = ` ${input} `;
  const now = new Date();
  let due = '', time = '', priority = 2, category = 'personal';

  text = text.replace(/\s!(high|urgent|h|1)\b/i, () => { priority = 3; return ' '; })
    .replace(/\s!(low|l|3)\b/i, () => { priority = 1; return ' '; })
    .replace(/\s!(med|medium|m|2)\b/i, () => { priority = 2; return ' '; });
  text = text.replace(/\s#(\w+)/g, (_, c) => { category = CATS[c.toLowerCase()] || category; return ' '; });

  text = text.replace(/\s(?:at\s)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/i, (_, h, m, ap) => {
    let hh = +h % 12; if (ap.toLowerCase() === 'pm') hh += 12;
    time = `${String(hh).padStart(2, '0')}:${m || '00'}`; return ' ';
  });
  text = text.replace(/\s(?:due\s|by\s|on\s)?(today|tonight|tomorrow|tmrw)\b/i, (_, w) => {
    due = isoDate(/tom|tmrw/i.test(w) ? addDays(now, 1) : now); return ' ';
  });
  text = text.replace(/\s(?:due\s|by\s|on\s)?(\d{4}-\d{2}-\d{2})\b/, (_, d) => { due = d; return ' '; });
  text = text.replace(/\s(?:due\s|by\s|on\s)?(\d{1,2})\/(\d{1,2})\b/, (_, mo, d) => {
    const x = new Date(now.getFullYear(), +mo - 1, +d);
    if (x < addDays(now, -1)) x.setFullYear(x.getFullYear() + 1);
    due = isoDate(x); return ' ';
  });
  text = text.replace(/\s(?:due\s|by\s|on\s|next\s)?(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\b/i, (_, d) => {
    const i = DAYS.indexOf(d.toLowerCase().slice(0, 3));
    due = isoDate(addDays(now, (i - now.getDay() + 7) % 7 || 7)); return ' ';
  });
  if (time && !due) due = isoDate(now);
  return { title: text.replace(/\s+/g, ' ').replace(/\s(due|by|on|at)\s*$/i, '').trim(), due, time, priority, category };
}
