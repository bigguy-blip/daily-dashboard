// Apple Reminders. Apple offers no web access to Reminders, so an Apple Shortcut on the iPhone or Mac
// reads the reminders and opens the dashboard with them in the link (after the #, which never leaves the device).
import { getState, update } from '../store.js';
import { categoryFromList } from './google.js';
import { isoDate } from '../classifier.js';

const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');
const to24 = (h, ap) => (ap ? (+h % 12) + (/p/i.test(ap) ? 12 : 0) : +h);

// Shortcuts can format dates many ways; read the common ones the same in every browser.
export function parseDue(due) {
  if (!due) return { date: '', time: '' };
  let m = due.match(/^(\d{4})-(\d{2})-(\d{2})$/);                       // 2026-12-22 (a plain date, no time zone)
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: '' };
  m = due.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);                       // ISO 8601 with time
  if (m) { const d = new Date(due); if (!isNaN(d)) return { date: isoDate(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; }
  m = due.match(/([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?:,? (?:at )?(\d{1,2}):(\d{2})\s*([AaPp]\.?[Mm]\.?)?)?/);  // Dec 22, 2026 at 5:00 PM
  if (m && MONTHS.includes(m[1].toLowerCase())) {
    const date = `${m[3]}-${pad(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${pad(m[2])}`;
    return { date, time: m[4] ? `${pad(to24(m[4], m[6]))}:${m[5]}` : '' };
  }
  m = due.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:,? (?:at )?(\d{1,2}):(\d{2})\s*([AaPp]\.?[Mm]\.?)?)?/);  // 12/22/26, 5:00 PM
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return { date: `${y}-${pad(m[1])}-${pad(m[2])}`, time: m[4] ? `${pad(to24(m[4], m[6]))}:${m[5]}` : '' };
  }
  const d = new Date(due);
  return isNaN(d) ? { date: '', time: '' } : { date: isoDate(d), time: '' };
}

// One reminder per line: Title | Due date | List | Priority   (only the title is required)
export function parseReminders(text) {
  const items = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [title, due = '', list = 'Reminders', pri = ''] = line.split('|').map((x) => x.trim());
    if (!title) continue;
    const { date, time } = parseDue(due);
    const priority = /high|!!!|^1$/i.test(pri) ? 3 : /low|^9$/i.test(pri) ? 1 : 2;
    items.push({ id: `apple:${hash(`${list}|${title}|${date}`)}`, source: 'apple', list, title, due: date, time, priority,
      category: categoryFromList(list), done: false, notes: '' });
  }
  return items;
}

export const apple = {
  tasks: () => getState().apple.items,
  import(text) {
    const items = parseReminders(text);
    update((s) => {
      s.apple = { ...s.apple, items };
      // forget "done" marks for reminders that are gone from Apple
      const ids = new Set(items.map((i) => i.id));
      for (const id of Object.keys(s.done)) if (id.startsWith('apple:') && !ids.has(id)) delete s.done[id];
    });
    return items.length;
  },
  clear() { update((s) => { s.apple = { ...s.apple, items: [] }; }); },
  // Handles https://…/daily-dashboard/#reminders=<text>
  handleLink() {
    const m = location.hash.match(/^#reminders=(.*)$/s);
    if (!m) return null;
    history.replaceState(null, '', location.pathname + location.search);
    let text = m[1];
    try { text = decodeURIComponent(text); } catch { /* already plain */ }
    return this.import(text);
  },
};
