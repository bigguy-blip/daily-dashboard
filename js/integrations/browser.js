// Data the browser extension reads from pages the user is signed in to (see extension/).
// Nobody needs a Google Client ID or a Microsoft app registration for this.
// Calendars and tasks sync to the user's other devices; mail and chats stay on the device that read them.
import { getState, update } from '../store.js';
import { categoryFromList } from './google.js';

export const APPS = { gmail: 'Gmail', gcal: 'Google Calendar', gtasks: 'Google Tasks', classroom: 'Google Classroom', outlook: 'Outlook mail', outcal: 'Outlook Calendar', todo: 'Microsoft To Do', slack: 'Slack', teams: 'Microsoft Teams', canvas: 'Canvas' };
// A direct sign-in brings the same data more completely, so it wins and nothing shows twice. If it hasn't
// worked for a day (expired, or that part was never allowed), the extension's reading is used in its place.
const COVERED = { gmail: ['google', 'emails'], gcal: ['google', 'events'], gtasks: ['google', 'tasks'], outlook: ['microsoft', 'emails'], outcal: ['microsoft', 'events'], todo: ['microsoft', 'tasks'] };
const DAY = 864e5;
const RANK = { dm: 0, mention: 1, channel: 2 };
// Mail and chats stay on the device that read them, so other devices don't list them.
const localOf = (key) => getState().cache.emails[`ext:${key}`] || getState().cache.chats[`ext:${key}`];
const COLORS = { gcal: '#3e63dd', outcal: '#0b8a8a' };
const MAX = 500;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const link = (v) => (/^https:\/\//i.test(v || '') ? str(v, 1000) : '');
const isDate = (v) => typeof v === 'string' && !isNaN(new Date(v));
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

const clean = {
  chats: (c, site) => ({ id: str(c.id, 300), kind: ['dm', 'mention'].includes(c.kind) ? c.kind : 'channel', name: str(c.name, 200), place: str(c.place, 100), count: Math.min(Math.max(Math.trunc(c.count) || 0, 0), 999), text: str(c.text, 300), when: str(c.when, 40), app: APPS[site], link: link(c.link) }),
  emails: (e) => isDate(e.date) && { id: str(e.id, 200), from: str(e.from, 300), subject: str(e.subject, 500), snippet: str(e.snippet, 300), date: e.date, unread: !!e.unread, labels: [], link: link(e.link) },
  events: (e, site) => isDate(e.start) && isDate(e.end) && { id: str(e.id, 300), title: str(e.title, 300), start: e.start, end: e.end, allDay: !!e.allDay, location: str(e.location, 300), calendar: APPS[site], color: COLORS[site] || '#8e4ec6', link: link(e.link) },
  tasks: (t, site) => ({ id: str(t.id, 300), title: str(t.title, 300), due: isDay(t.due) ? t.due : '', time: /^\d\d:\d\d$/.test(t.time) ? t.time : '', list: t.list === APPS[site] ? '' : str(t.list, 100), notes: '', done: false, priority: 2,
    category: ['classroom', 'canvas'].includes(site) ? 'assignment' : categoryFromList(str(t.list, 100)), link: link(t.link) }),
};

// Any script on the page could post such a message, so everything is checked and cut to size here.
export function readItems(msg) {
  if (msg?.v !== 1 || !Array.isArray(msg.sources) || msg.sources.length > 50) throw new Error('The extension sent something this dashboard can’t read. Update both and try again.');
  const sources = msg.sources.map((s) => {
    if (!Object.hasOwn(APPS, s?.site) || typeof s.key !== 'string' || !s.key.startsWith(`${s.site}:`) || s.key.length > 200) throw new Error('The extension sent an app this dashboard doesn’t know. Refresh the dashboard to update it.');
    const out = { key: s.key, site: s.site, updated: Date.now() };
    for (const part of Object.keys(clean)) {
      if (!Array.isArray(s[part])) continue;
      out[part] = s[part].slice(0, MAX).map((x) => x && clean[part](x, s.site)).filter((x) => x && x.id && (x.title || x.subject || x.from || x.name)).map((x) => ({ ...x, source: s.site }));
    }
    if (s.range && isDate(s.range.from) && isDate(s.range.to)) out.range = { from: s.range.from, to: s.range.to };
    return out;
  });
  const add = (Array.isArray(msg.add) ? msg.add : []).slice(0, 50).filter((t) => /^web-[\w-]{8,60}$/.test(t?.id) && str(t.title, 300).trim())
    .map((t) => ({ id: t.id, title: str(t.title, 300).trim(), due: isDay(t.due) ? t.due : '', notes: [str(t.notes, 1000), link(t.link)].filter(Boolean).join('\n') }));
  return { sources, add };
}

export function applyItems({ sources }) {
  const old = Date.now() - 35 * 864e5;
  update((s) => {
    for (const { key, site, emails, events, tasks, chats, range, updated } of sources) {
      s.cache.synced[`ext:${key}`] = updated;
      if (emails) { s.cache.emails[`ext:${key}`] = emails; }
      if (chats) { s.cache.chats[`ext:${key}`] = chats; }
      const was = s.ext[key] || { site, updated: 0 };
      const next = { site };
      if (tasks) next.tasks = tasks;
      if (events) {
        // A calendar page shows only some days, so events on the other days stay as they were.
        const fresh = new Set(events.map((e) => e.id));
        const outside = (e) => !range || new Date(e.end) <= new Date(range.from) || new Date(e.start) >= new Date(range.to);
        next.events = [...(was.events || []).filter((e) => !fresh.has(e.id) && outside(e)), ...events].filter((e) => +new Date(e.end) > old);
      }
      const same = JSON.stringify([was.tasks, was.events]) === JSON.stringify([next.tasks, next.events]);
      s.ext[key] = same && was.updated ? was : { ...next, updated };
    }
  });
}

// Tasks saved from any page become ordinary dashboard tasks.
export function addSaved({ add }) {
  const have = new Set(getState().tasks.map((t) => t.id));
  const fresh = add.filter((t) => !have.has(t.id) && !getState().tombstones[t.id]);
  if (fresh.length) update((s) => { s.tasks.push(...fresh.map((t) => ({ ...t, time: '', category: 'personal', priority: 2, done: false, created: Date.now() }))); });
  return fresh.length;
}

const shown = (site) => {
  const [id, part] = COVERED[site] || [];
  const s = getState();
  return !(id && s.connections[id] && Date.now() - (s.cache.synced[`${id}:${part}`] || 0) < DAY);
};
const unique = (list) => [...new Map(list.map((x) => [x.id, x])).values()];
export const browser = {
  sources: () => Object.entries(getState().ext).filter(([key, s]) => s.tasks || s.events || localOf(key)).map(([key, s]) => ({ key, name: APPS[s.site] || 'App', covered: !shown(s.site), updated: getState().cache.synced[`ext:${key}`] || s.updated,
    count: (s.tasks || s.events || localOf(key) || []).length })),
  emails: (cached) => unique(Object.entries(cached).filter(([k]) => k.startsWith('ext:') && shown(k.split(':')[1])).flatMap(([, v]) => v)),
  // Whether the extension stands in for a direct sign-in's emails, events or tasks.
  replaces: (id, part) => Object.values(getState().ext).some((x) => {
    const c = COVERED[x.site];
    return c && c[0] === id && c[1] === part && shown(x.site);
  }),
  // Unread Slack and Teams chats: people first, then mentions, then channels.
  chats: () => unique(Object.values(getState().cache.chats).flat()).sort((a, b) => RANK[a.kind] - RANK[b.kind]),
  events: () => unique(Object.values(getState().ext).filter((s) => shown(s.site)).flatMap((s) => s.events || [])),
  tasks: () => unique(Object.values(getState().ext).filter((s) => shown(s.site)).flatMap((s) => s.tasks || [])),
  remove(key) {
    update((s) => { delete s.ext[key]; delete s.cache.emails[`ext:${key}`]; delete s.cache.chats[`ext:${key}`]; delete s.cache.synced[`ext:${key}`]; s.tombstones[`ext:${key}`] = Date.now(); });
  },
};
