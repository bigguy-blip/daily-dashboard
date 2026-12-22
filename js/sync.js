// Pulls mail, calendar and task data from every connected app into one local cache.
import { getState, update } from './store.js';
import { google } from './integrations/google.js';
import { microsoft } from './integrations/microsoft.js';
import { icsfeed } from './integrations/icsfeed.js';
import { apple } from './integrations/apple.js';
import { browser } from './integrations/browser.js';
import { addDays } from './classifier.js';

export const providers = { google, microsoft };
export const syncStatus = {}; // source -> { error, reconnect, busy, warnings }

function range() {
  const now = new Date();
  return { from: addDays(new Date(now.getFullYear(), now.getMonth(), 1), -7), to: addDays(new Date(now.getFullYear(), now.getMonth() + 2, 1), 7) };
}

const PART_LABEL = { emails: 'Mail', events: 'Calendar', tasks: 'Tasks' };

export async function syncAll(onChange = () => {}) {
  const r = range();
  const jobs = [];
  for (const p of Object.values(providers)) {
    if (p.isConnected()) jobs.push(runProvider(p, r, onChange));
  }
  // drop cached events of calendars removed on another device
  const feedIds = new Set(icsfeed.feeds().map((f) => `ics:${f.id}`));
  update((s) => { for (const k of Object.keys(s.cache.events)) if (k.startsWith('ics:') && !feedIds.has(k)) delete s.cache.events[k]; }, { fromSync: true });
  for (const feed of icsfeed.feeds()) {
    const source = `ics:${feed.id}`;
    jobs.push((async () => {
      syncStatus[source] = { busy: true }; onChange();
      try {
        const events = await icsfeed.syncFeed(feed, r);
        update((s) => { s.cache.events[source] = events; s.cache.synced[source] = Date.now(); }, { fromSync: true });
        syncStatus[source] = {};
      } catch (err) { syncStatus[source] = { error: err.message }; }
      onChange();
    })());
  }
  await Promise.all(jobs);
}

async function runProvider(p, r, onChange) {
  syncStatus[p.id] = { busy: true };
  onChange();
  const problems = [];
  let reconnect = false;
  await Promise.all(Object.entries(p.parts).map(async ([part, fn]) => {
    try {
      const data = await fn(r);
      update((s) => { s.cache[part][p.id] = data; s.cache.synced[`${p.id}:${part}`] = Date.now(); }, { fromSync: true });
    } catch (err) {
      problems.push(`${PART_LABEL[part]}: ${err.message}`);
      reconnect ||= !!err.reconnect;
    }
  }));
  update((s) => { s.cache.synced[p.id] = Date.now(); }, { fromSync: true });
  // If every part failed the same way (e.g. expired sign-in), show one message.
  const unique = [...new Set(problems.map((x) => x.replace(/^\w+: /, '')))];
  syncStatus[p.id] = problems.length ? { error: problems.length === 3 && unique.length === 1 ? unique[0] : problems.join(' · '), reconnect } : {};
  onChange();
}

const direct = (part) => Object.entries(getState().cache[part]).filter(([k]) => !k.startsWith('ext:') && !browser.replaces(k, part)).flatMap(([, v]) => v);
export function allEmails() {
  return [...direct('emails'), ...browser.emails(getState().cache.emails)];
}
export function allRemoteEvents() {
  return [...direct('events'), ...browser.events()];
}
// Tasks from Google Tasks, Microsoft To Do, Apple Reminders and the browser extension.
export function externalTasks() {
  const s = getState();
  return [...direct('tasks'), ...apple.tasks(), ...browser.tasks()].filter((t) => !s.done[t.id]);
}
export function hasAnyConnection() {
  const s = getState();
  return !!(s.connections.google || s.connections.microsoft || s.ics.length || s.apple.items.length || Object.keys(s.ext).length);
}

export async function completeExternal(task) {
  update((s) => { s.done[task.id] = Date.now(); });       // hide right away, on every device
  if (!providers[task.source]) return;                       // Apple and pages read by the extension can't be written back
  try {
    await providers[task.source].completeTask(task);
    update((s) => { s.cache.tasks[task.source] = (s.cache.tasks[task.source] || []).filter((t) => t.id !== task.id); }, { fromSync: true });
  } catch (err) {
    update((s) => { delete s.done[task.id]; });
    throw err;
  }
}
