// Hands the holdings to the dashboard tab. This lives here and not in the popup because the popup
// closes, and its code stops, as soon as another tab comes to the front.

// Runs inside the dashboard page and resolves once the dashboard says it has the holdings.
function handOver(payload) {
  return new Promise((resolve) => {
    const done = (r) => { clearInterval(again); clearTimeout(stop); removeEventListener('message', answer); resolve(r); };
    const answer = (ev) => {
      if (ev.source !== window || ev.data?.source !== 'daily-dashboard' || ev.data.type !== 'holdings-received') return;
      done(ev.data.error ? { ok: false, error: String(ev.data.error) } : { ok: true });
    };
    const send = () => window.postMessage({ source: 'daily-dashboard-extension', type: 'holdings', v: 1, ...payload }, location.origin);
    addEventListener('message', answer);
    // The dashboard may still be starting, so ask again until it answers. It ignores repeats by id.
    const again = setInterval(send, 500);
    const stop = setTimeout(() => done({ ok: false, error: 'The dashboard didn\u2019t answer. Check that it is the latest version, then try again.' }), 8000);
    send();
  });
}

const loaded = (tabId) => new Promise((resolve) => {
  const finish = () => { chrome.tabs.onUpdated.removeListener(watch); clearTimeout(timer); resolve(); };
  const watch = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
  const timer = setTimeout(finish, 15000);
  chrome.tabs.onUpdated.addListener(watch);
  chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') finish(); }, finish);
});

const allowed = (...urls) => chrome.permissions.contains({ origins: urls.map((u) => `${new URL(u).origin}/*`) });
const bare = (url) => (url || '').split(/[?#]/)[0];

// quiet: an automatic update. It only uses a dashboard tab that is already open and never brings it to the front.
async function deliver({ tabId, url, quiet }) {
  const { pending } = await chrome.storage.local.get('pending');
  if (!pending) return { ok: false, error: 'There is nothing to send yet. Open your Robinhood holdings first.' };
  let tab;
  if (tabId) tab = await chrome.tabs.get(tabId);
  else {
    // Tab addresses are only visible for the one site the person allowed.
    const open = await chrome.tabs.query({ url: `${new URL(url).origin}/*` });
    tab = open.find((t) => bare(t.url) === url);
    if (!tab && quiet) return { ok: false, waiting: true };
    tab ||= await chrome.tabs.create({ url, active: false });
  }
  await loaded(tab.id);
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: handOver, args: [{ ...pending, auto: !!quiet }] });
  if (result?.ok) {
    // A newer reading may have arrived while this one was being handed over.
    const now = (await chrome.storage.local.get('pending')).pending;
    if (now?.id === pending.id) await chrome.storage.local.remove('pending');
    if (!quiet) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    }
  }
  return result || { ok: false, error: 'The dashboard couldn\u2019t be reached.' };
}

chrome.runtime.onMessage.addListener((msg, _from, reply) => {
  if (msg?.type !== 'deliver') return false;
  deliver(msg).catch((err) => ({ ok: false, error: err.message })).then(async (r) => {
    // Kept so the popup can show it if it was closed in the meantime.
    if (!r.ok) await chrome.storage.session.set({ problem: r.error });
    await chrome.action.setBadgeText({ text: r.ok ? '' : '!' });
    reply(r);
  });
  return true;
});

// ---------- automatic updates, once the person has linked their dashboard ----------
// Only pages the person opens themselves are read. The extension never opens or reloads Robinhood on its own.
const reading = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readQuietly(tabId) {
  if (reading.has(tabId)) return;
  reading.add(tabId);
  try {
    let last = '';
    // The list fills in after the page loads, so wait for two readings in a row that agree.
    for (const wait of [1500, 1500, 2000, 3000, 4000, 6000]) {
      await sleep(wait);
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, files: ['reader.js'] });
      if (!result?.ok) { last = ''; continue; }
      const shape = JSON.stringify([result.holdings.map((h) => [h.symbol, h.shares, h.cost]), result.skipped]);
      if (shape !== last) { last = shape; continue; }
      await chrome.storage.local.set({ pending: { id: crypto.randomUUID(), broker: 'robinhood', holdings: result.holdings, skipped: result.skipped, readAt: Date.now() } });
      const { dashboard } = await chrome.storage.local.get('dashboard');
      await deliver({ url: dashboard, quiet: true });
      return;
    }
  } finally { reading.delete(tabId); }
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  // tab.url is only filled in for sites the person allowed.
  if (!tab.url || !(info.url || info.status === 'complete')) return;
  const { dashboard, pending } = await chrome.storage.local.get(['dashboard', 'pending']);
  if (!dashboard || !(await allowed(dashboard, 'https://robinhood.com'))) return;
  try {
    if (/^https:\/\/robinhood\.com\/account(\/|$|\?)/.test(tab.url)) await readQuietly(tabId);
    else if (pending && info.status === 'complete' && bare(tab.url) === dashboard) await deliver({ tabId, quiet: true });
  } catch { /* the tab was closed or moved on; the next visit tries again */ }
});
