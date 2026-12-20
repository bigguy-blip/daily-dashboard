// Pulls mail and calendar data from every connected app into one local cache.
import { getState, update } from './store.js';
import { google } from './integrations/google.js';
import { microsoft } from './integrations/microsoft.js';
import { icsfeed } from './integrations/icsfeed.js';
import { addDays } from './classifier.js';

export const providers = { google, microsoft };
export const syncStatus = {}; // source -> { error, reconnect, busy }

function range() {
  const now = new Date();
  return { from: addDays(new Date(now.getFullYear(), now.getMonth(), 1), -7), to: addDays(new Date(now.getFullYear(), now.getMonth() + 2, 1), 7) };
}

export async function syncAll(onChange = () => {}) {
  const r = range();
  const jobs = [];
  for (const p of Object.values(providers)) {
    if (!p.isConnected()) continue;
    jobs.push(run(p.id, () => p.sync(r), onChange));
  }
  for (const feed of icsfeed.feeds()) {
    jobs.push(run(`ics:${feed.id}`, async () => ({ events: await icsfeed.syncFeed(feed, r) }), onChange));
  }
  await Promise.all(jobs);
}

async function run(source, fn, onChange) {
  syncStatus[source] = { busy: true };
  onChange();
  try {
    const { emails, events } = await fn();
    update((s) => {
      if (emails) s.cache.emails[source] = emails;
      if (events) s.cache.events[source] = events;
      s.cache.synced[source] = Date.now();
    });
    syncStatus[source] = {};
  } catch (err) {
    syncStatus[source] = { error: err.message, reconnect: !!err.reconnect };
  }
  onChange();
}

export function allEmails() {
  return Object.values(getState().cache.emails).flat();
}
export function allRemoteEvents() {
  return Object.values(getState().cache.events).flat();
}
export function hasAnyConnection() {
  const c = getState().connections;
  return !!(c.google || c.microsoft || c.ics.length);
}
