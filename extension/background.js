// Reads the pages the person turned on and hands what it finds to the dashboard tab. This lives here and
// not in the popup because the popup closes, and its code stops, as soon as another tab comes to the front.
importScripts('sites.js');

// Waiting to be handed over, all in chrome.storage.local:
//   pending  the latest Robinhood reading
//   items    { key: latest reading of one inbox, calendar or list }
//   add      tasks the person saved from a page

// Runs inside the dashboard page and resolves once the dashboard says it has the data.
function handOver(type, payload) {
  return new Promise((resolve) => {
    const done = (r) => { clearInterval(again); clearTimeout(stop); removeEventListener('message', answer); resolve(r); };
    const answer = (ev) => {
      if (ev.source !== window || ev.data?.source !== 'daily-dashboard' || ev.data.type !== `${type}-received`) return;
      done(ev.data.error ? { ok: false, error: String(ev.data.error) } : { ok: true });
    };
    const send = () => window.postMessage({ source: 'daily-dashboard-extension', type, v: 1, ...payload }, location.origin);
    addEventListener('message', answer);
    // The dashboard may still be starting, so ask again until it answers. It ignores repeats by id.
    const again = setInterval(send, 500);
    const stop = setTimeout(() => done({ ok: false, error: 'The dashboard didn\u2019t answer. Refresh it to get the latest version, then try again.' }), 8000);
    send();
  });
}

// What the open dashboard understands: "holdings-v1 items-v1", or '' when the page isn't the dashboard.
const abilities = () => document.querySelector('meta[name="daily-dashboard"]')?.content || '';
const TOO_OLD = 'Your dashboard is an older version that can only take Robinhood, so your other apps were not brought in. Refresh the dashboard and try again. What was read is kept here until it works.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bare = (url) => (url || '').split(/[?#]/)[0];
const get = async (key) => (await chrome.storage.local.get(key))[key];
const allowed = (origins) => chrome.permissions.contains({ origins });
const originOf = (url) => `${new URL(url).origin}/*`;

// Changes to stored readings run one at a time, so two pages read at once can't undo each other.
let queue = Promise.resolve();
const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

const loaded = (tabId) => new Promise((resolve) => {
  const finish = () => { chrome.tabs.onUpdated.removeListener(watch); clearTimeout(timer); resolve(); };
  const watch = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
  const timer = setTimeout(finish, 15000);
  chrome.tabs.onUpdated.addListener(watch);
  chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') finish(); }, finish);
});

// The dashboard, if the person linked it and Chrome still allows it.
async function dashboardUrl() {
  const url = await get('dashboard');
  return url && await allowed([originOf(url)]) ? url : null;
}
const dashboardTab = async (url) => (await chrome.tabs.query({ url: originOf(url) })).find((t) => bare(t.url) === url);

// ---------- handing over ----------
// quiet: an automatic update. It only uses a dashboard tab that is already open and never brings it to the front.
let delivering = Promise.resolve();
const deliver = (opts) => { const p = delivering.then(() => deliverNow(opts)); delivering = p.catch(() => {}); return p; };

async function deliverNow({ tabId, url, quiet }) {
  const { pending, items = {}, add = [] } = await chrome.storage.local.get(['pending', 'items', 'add']);
  const sources = Object.values(items);
  if (!pending && !sources.length && !add.length) return { ok: false, nothing: true, error: 'There is nothing to send yet.' };
  let tab;
  if (tabId) tab = await chrome.tabs.get(tabId);
  else {
    tab = await dashboardTab(url);
    if (!tab && quiet) return { ok: false, waiting: true };
    tab ||= await chrome.tabs.create({ url, active: false });
  }
  await loaded(tab.id);
  const send = async (type, payload) => (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: handOver, args: [type, { ...payload, auto: !!quiet }] }))[0].result
    || { ok: false, error: 'The dashboard couldn\u2019t be reached.' };
  let result = { ok: true };
  if (sources.length || add.length) {
    const [{ result: can }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: abilities });
    result = can && !can.split(' ').includes('items-v1') ? { ok: false, error: TOO_OLD } : await send('items', { id: crypto.randomUUID(), sources, add });
    if (result.ok) {
      await inTurn(async () => {
        // Newer readings may have arrived while these were being handed over; keep those.
        const now = await chrome.storage.local.get(['items', 'add']);
        for (const s of sources) if (now.items?.[s.key]?.readAt === s.readAt) delete now.items[s.key];
        const sent = new Set(add.map((t) => t.id));
        await chrome.storage.local.set({ items: now.items || {}, add: (now.add || []).filter((t) => !sent.has(t.id)) });
      });
    }
  }
  if (pending) {
    const r = await send('holdings', pending);
    if (r.ok) await inTurn(async () => { if ((await get('pending'))?.id === pending.id) await chrome.storage.local.remove('pending'); });
    else if (result.ok) result = r;
  }
  if (result.ok && !quiet) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }
  return { ...result, items: sources.length + add.length, holdings: !!pending };
}

// ---------- reading ----------
async function readOnce(tabId, site) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, files: [site.id === 'robinhood' ? 'reader.js' : 'collect.js'] });
  return result;
}
// What has to stay the same for a reading to count as settled. Prices move, so they are left out.
const shapeOf = (site, r) => JSON.stringify(site.id === 'robinhood' ? [r.holdings.map((h) => [h.symbol, h.shares, h.cost]), r.skipped] : r.source);

function keep(site, r, url) {
  return inTurn(async () => {
    if (site.id === 'robinhood') {
      await chrome.storage.local.set({ pending: { id: crypto.randomUUID(), broker: 'robinhood', holdings: r.holdings, skipped: r.skipped, readAt: Date.now() } });
      return;
    }
    const { items = {}, homes = {}, seen = {} } = await chrome.storage.local.get(['items', 'homes', 'seen']);
    items[r.source.key] = { ...r.source, readAt: Date.now() };
    // Remembers which Canvas or Outlook address the person uses, for "Update everything now".
    if (url && ['canvas', 'outlook', 'outcal', 'todo', 'classroom'].includes(site.id)) homes[site.id] = bare(url);
    seen[site.id] = Date.now();
    await chrome.storage.local.set({ items, homes, seen });
  });
}

// Pages fill in after they load, so wait for two readings in a row that agree.
async function readSettled(tabId, site) {
  let last = '';
  let r;
  for (const wait of [1500, 1500, 2000, 3000, 4000, 6000]) {
    await sleep(wait);
    r = await readOnce(tabId, site);
    if (!r?.ok) { last = ''; continue; }
    const shape = shapeOf(site, r);
    if (shape === last) return r;
    last = shape;
  }
  return r?.ok ? { ok: false, reason: 'not-settled' } : r;
}

// ---------- automatic updates ----------
// Only pages the person has open are read. Nothing is opened or reloaded unless they press "Update everything now".
const reading = new Set();
async function readQuietly(tabId, site) {
  if (reading.has(tabId)) return;
  reading.add(tabId);
  try {
    const r = await readSettled(tabId, site);
    const { url } = await chrome.tabs.get(tabId);
    if (r?.ok && siteFor(url)?.id === site.id) await keep(site, r, url);
  } finally { reading.delete(tabId); }
  const dash = await dashboardUrl();
  if (dash) await deliver({ url: dash, quiet: true });
}

// An inbox can stay open all day without loading again, so open tabs are read again now and then.
async function refreshOpenTabs() {
  const dash = await dashboardUrl();
  if (!dash || !(await dashboardTab(dash))) return;
  for (const site of SITES) {
    if (site.id === 'robinhood' || !(await allowed(site.origins))) continue;
    for (const tab of await chrome.tabs.query({ url: site.origins })) {
      if (tab.discarded || tab.status !== 'complete' || siteFor(tab.url)?.id !== site.id || reading.has(tab.id)) continue;
      const r = await readOnce(tab.id, site).catch(() => null);
      if (r?.ok) await keep(site, r, tab.url);
    }
  }
  await deliver({ url: dash, quiet: true });
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  // tab.url is only filled in for sites the person allowed.
  if (!tab.url || !(info.url || info.status === 'complete') || opened.has(tabId)) return;
  const dash = await dashboardUrl();
  if (!dash) return;
  try {
    const site = siteFor(tab.url);
    if (site && await allowed(site.origins)) await readQuietly(tabId, site);
    else if (info.status === 'complete' && bare(tab.url) === dash) { await deliver({ tabId, quiet: true }); await refreshOpenTabs(); }
  } catch { /* the tab was closed or moved on; the next visit tries again */ }
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const dash = await dashboardUrl();
  const tab = dash && await chrome.tabs.get(tabId).catch(() => null);
  if (tab && tab.status === 'complete' && bare(tab.url) === dash) refreshOpenTabs().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('refresh', { periodInMinutes: 5 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('refresh', { periodInMinutes: 5 }));
chrome.alarms.onAlarm.addListener(() => { refreshOpenTabs().catch(() => {}); });

// ---------- "Update everything now" ----------
// The person pressed the button, so each app that is on is opened in the background, read and closed again.
const opened = new Set();
async function updateAll() {
  const homes = (await get('homes')) || {};
  const report = await Promise.all(SITES.map(async (site) => {
    if (site.id === 'robinhood' || !(await allowed(site.origins))) return null;
    const open = (await chrome.tabs.query({ url: site.origins })).find((t) => siteFor(t.url)?.id === site.id);
    const url = homes[site.id] || site.open;
    if (!open && !url) return { name: site.name, reason: 'visit-once' };
    let mine;
    try {
      const tab = open || (mine = await chrome.tabs.create({ url, active: false }));
      if (mine) { opened.add(mine.id); await loaded(mine.id); }
      const now = await chrome.tabs.get(tab.id);
      // Sent somewhere else, usually to a sign-in page.
      if (siteFor(now.url)?.id !== site.id) return { name: site.name, reason: 'sign-in' };
      const r = await readSettled(tab.id, site);
      if (!r?.ok) return { name: site.name, reason: r?.reason || 'not-found' };
      await keep(site, r, now.url);
      return { name: site.name, ok: true };
    } catch { return { name: site.name, reason: 'not-found' }; } finally {
      if (mine) { opened.delete(mine.id); await chrome.tabs.remove(mine.id).catch(() => {}); }
    }
  }));
  const dash = await dashboardUrl();
  const sent = dash ? await deliver({ url: dash, quiet: true }) : { ok: false };
  return { report: report.filter(Boolean), sent };
}

chrome.runtime.onMessage.addListener((msg, _from, reply) => {
  if (msg?.type === 'update-all') { updateAll().then(reply, (err) => reply({ report: [], sent: { ok: false, error: err.message } })); return true; }
  if (msg?.type === 'refresh') { refreshOpenTabs().then(() => reply({}), () => reply({})); return true; }
  if (msg?.type !== 'deliver') return false;
  deliver(msg).catch((err) => ({ ok: false, error: err.message })).then(async (r) => {
    // Kept so the popup can show it if it was closed in the meantime.
    if (!r.ok) await chrome.storage.session.set({ problem: r.error });
    await chrome.action.setBadgeText({ text: r.ok ? '' : '!' });
    reply(r);
  });
  return true;
});
