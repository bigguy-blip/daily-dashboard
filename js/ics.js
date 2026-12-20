// Minimal iCalendar (.ics) reader and writer. Handles all-day events, UTC/local times,
// and the common repeat rules (daily/weekly/monthly/yearly with INTERVAL, COUNT, UNTIL, BYDAY).
const DAYMAP = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function unescape(v) {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}
function parseDate(value, params) {
  if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(value)) {
    return { date: new Date(+value.slice(0, 4), +value.slice(4, 6) - 1, +value.slice(6, 8)), allDay: true };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const parts = [+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]];
  // TZID times are treated as the device's local time (correct when you are in that zone).
  return { date: m[7] ? new Date(Date.UTC(...parts)) : new Date(...parts), allDay: false };
}

export function parseICS(text, { from, to, source, calendar, color }) {
  const lines = unfold(text);
  const out = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (ev?.start) expand(ev, from, to, out, { source, calendar, color }); ev = null; continue; }
    if (!ev) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const [name, ...paramParts] = line.slice(0, idx).split(';');
    const params = paramParts.join(';');
    const value = line.slice(idx + 1);
    switch (name.toUpperCase()) {
      case 'SUMMARY': ev.title = unescape(value); break;
      case 'LOCATION': ev.location = unescape(value); break;
      case 'UID': ev.uid = value; break;
      case 'DTSTART': { const d = parseDate(value, params); if (d) { ev.start = d.date; ev.allDay = d.allDay; } break; }
      case 'DTEND': { const d = parseDate(value, params); if (d) ev.end = d.date; break; }
      case 'RRULE': ev.rrule = Object.fromEntries(value.split(';').map((p) => p.split('='))); break;
      case 'EXDATE': value.split(',').forEach((v) => { const d = parseDate(v, params); if (d) ev.exdates.push(+d.date); }); break;
      case 'STATUS': ev.cancelled = value === 'CANCELLED'; break;
    }
  }
  return out;
}

function expand(ev, from, to, out, meta) {
  if (ev.cancelled) return;
  const dur = (ev.end ? +ev.end : +ev.start + (ev.allDay ? 864e5 : 36e5)) - +ev.start;
  const push = (start) => {
    if (ev.exdates.includes(+start)) return;
    const end = new Date(+start + dur);
    if (end < from || start > to) return;
    out.push({ id: `${meta.source}:${ev.uid || ev.title}:${+start}`, title: ev.title || '(no title)', start: start.toISOString(),
      end: end.toISOString(), allDay: ev.allDay, location: ev.location || '', ...meta });
  };
  const r = ev.rrule;
  if (!r) return push(ev.start);
  const interval = +(r.INTERVAL || 1);
  const until = r.UNTIL ? parseDate(r.UNTIL, '').date : null;
  const max = r.COUNT ? +r.COUNT : Infinity;
  const byday = r.BYDAY ? r.BYDAY.split(',').map((d) => DAYMAP[d.slice(-2)]) : null;
  let count = 0;
  const cur = new Date(ev.start);
  for (let guard = 0; guard < 3000 && count < max; guard++) {
    if (until && cur > until) break;
    if (cur > to) break;
    if (r.FREQ === 'WEEKLY' && byday) {
      // walk each day of this week
      const weekStart = new Date(cur); weekStart.setDate(cur.getDate() - cur.getDay());
      for (let i = 0; i < 7 && count < max; i++) {
        const d = new Date(weekStart); d.setDate(weekStart.getDate() + i);
        d.setHours(ev.start.getHours(), ev.start.getMinutes(), ev.start.getSeconds());
        if (d < ev.start || !byday.includes(d.getDay())) continue;
        if (until && d > until) break;
        count++; push(d);
      }
      cur.setDate(cur.getDate() + 7 * interval);
      continue;
    }
    count++; push(new Date(cur));
    if (r.FREQ === 'DAILY') cur.setDate(cur.getDate() + interval);
    else if (r.FREQ === 'WEEKLY') cur.setDate(cur.getDate() + 7 * interval);
    else if (r.FREQ === 'MONTHLY') cur.setMonth(cur.getMonth() + interval);
    else if (r.FREQ === 'YEARLY') cur.setFullYear(cur.getFullYear() + interval);
    else break;
  }
}

// Build an .ics file with an alarm, so a reminder also lands in the phone/computer's own calendar app.
export function buildICS({ title, start, end, allDay = false, alarmMinutes = 0, repeat = 'none', notes = '' }) {
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const fmtDay = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const esc = (s) => String(s).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  const s = new Date(start), e = end ? new Date(end) : new Date(+s + (allDay ? 864e5 : 18e5));
  const rr = { daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', monthly: 'FREQ=MONTHLY' }[repeat];
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daily Dashboard//EN', 'BEGIN:VEVENT',
    `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@daily-dashboard`,
    `DTSTAMP:${fmt(new Date())}`,
    allDay ? `DTSTART;VALUE=DATE:${fmtDay(s)}` : `DTSTART:${fmt(s)}`,
    allDay ? `DTEND;VALUE=DATE:${fmtDay(e)}` : `DTEND:${fmt(e)}`,
    `SUMMARY:${esc(title)}`,
    notes ? `DESCRIPTION:${esc(notes)}` : null,
    rr ? `RRULE:${rr}` : null,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, `TRIGGER:-PT${alarmMinutes}M`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean).join('\r\n');
}
