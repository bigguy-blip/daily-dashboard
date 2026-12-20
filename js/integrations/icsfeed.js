// Any calendar that can share an .ics link or file: Apple iCloud Calendar, Google, Outlook,
// school systems (Canvas, Blackboard), sports schedules, etc.
import { getState, update, uid } from '../store.js';
import { parseICS } from '../ics.js';

const normalize = (url) => url.trim().replace(/^webcal:\/\//i, 'https://');

async function fetchText(url) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (r.ok) return await r.text();
    throw new Error(`HTTP ${r.status}`);
  } catch (err) {
    // Many calendar hosts (including iCloud) do not allow browsers to read their feeds directly.
    const proxy = getState().settings.corsProxy.trim();
    if (!proxy) throw new Error('This calendar host blocks direct browser access. Add a CORS proxy in Connections, or import the .ics file instead.');
    const r = await fetch(proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url));
    if (!r.ok) throw new Error(`Proxy returned ${r.status}`);
    return r.text();
  }
}

export const icsfeed = {
  id: 'ics',
  name: 'Calendar link or file',
  provides: ['Apple / iCloud Calendar', 'Canvas & school calendars', 'Any .ics feed'],
  feeds: () => getState().connections.ics,

  async addUrl(name, url, color) {
    const feed = { id: uid(), name: name || 'Calendar', url: normalize(url), color };
    await fetchText(feed.url).then((t) => { if (!t.includes('BEGIN:VCALENDAR')) throw new Error('That link is not a calendar (.ics) feed.'); });
    update((s) => { s.connections.ics.push(feed); });
    return feed;
  },
  addFile(name, text, color) {
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error('That file is not a calendar (.ics) file.');
    update((s) => { s.connections.ics.push({ id: uid(), name, text, color }); });
  },
  remove(id) {
    update((s) => { s.connections.ics = s.connections.ics.filter((f) => f.id !== id); delete s.cache.events[`ics:${id}`]; });
  },
  async syncFeed(feed, { from, to }) {
    const text = feed.text || await fetchText(feed.url);
    return parseICS(text, { from, to, source: `ics:${feed.id}`, calendar: feed.name, color: feed.color });
  },
};
