// Finances: accounts, investments, bills and spending. Everything is stored on this device
// (and in your own Drive/OneDrive if device sync is on). Prices come straight from the
// quote services below; no other server is involved.
import { getState, update } from './store.js';
import { isoDate } from './classifier.js';

export const ACCOUNT_TYPES = { cash: 'Checking', savings: 'Savings', invest: 'Investing (cash)', credit: 'Credit card', loan: 'Loan', other: 'Other' };
export const DEBT = ['credit', 'loan'];
export const SPEND_CATS = { food: '🍔 Food', groceries: '🛒 Groceries', transport: '🚗 Transport', shopping: '🛍️ Shopping', bills: '🧾 Bills', fun: '🎉 Fun', health: '💊 Health', school: '🎓 School', other: '📦 Other' };

const money = (n, cents = true) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 }).format(n || 0);
export const fmtMoney = (n, cents = true) => (getState().settings.hideMoney ? '•••••' : money(n, cents));
export const num = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  return isNaN(n) ? 0 : neg ? -n : n;
};

// ---------- prices ----------
// Common coins on Robinhood -> CoinGecko ids (free, no key, works from a browser).
const COINS = { BTC: 'bitcoin', ETH: 'ethereum', DOGE: 'dogecoin', SOL: 'solana', LTC: 'litecoin', BCH: 'bitcoin-cash', ETC: 'ethereum-classic',
  SHIB: 'shiba-inu', AVAX: 'avalanche-2', LINK: 'chainlink', UNI: 'uniswap', XLM: 'stellar', ADA: 'cardano', XRP: 'ripple', PEPE: 'pepe',
  COMP: 'compound-governance-token', AAVE: 'aave', XTZ: 'tezos', USDC: 'usd-coin', BONK: 'bonk', ARB: 'arbitrum', SUI: 'sui', HBAR: 'hedera-hashgraph' };
export const isKnownCoin = (sym) => !!COINS[sym];

export const quote = (h) => getState().cache.quotes?.[h.symbol];
export const priceOf = (h) => quote(h)?.price ?? h.price ?? 0;

export function portfolio() {
  const hs = getState().holdings;
  let value = 0, cost = 0, dayChange = 0, live = 0;
  const rows = hs.map((h) => {
    const q = quote(h);
    const price = priceOf(h);
    const v = price * h.shares;
    const c = (h.cost || 0) * h.shares;
    const day = q?.prev ? (q.price - q.prev) * h.shares : 0;
    value += v; cost += h.cost ? c : v; dayChange += day; if (q) live++;
    return { h, price, value: v, gain: h.cost ? v - c : null, gainPct: h.cost && c ? (v - c) / c : null, day, dayPct: q?.prev ? (q.price - q.prev) / q.prev : null };
  }).sort((a, b) => b.value - a.value);
  return { rows, value, gain: value - cost, gainPct: cost ? (value - cost) / cost : 0, dayChange, live, total: hs.length };
}

export function netWorth() {
  const p = portfolio();
  let assets = p.value, debts = 0;
  for (const a of getState().accounts) {
    if (DEBT.includes(a.type)) debts += Math.abs(a.balance || 0); else assets += a.balance || 0;
  }
  return { assets, debts, total: assets - debts, invested: p.value };
}

let quoting = null;
export async function refreshQuotes(force = false) {
  const s = getState();
  const hs = s.holdings;
  if (!hs.length || quoting) return quoting;
  const last = s.cache.quotesAt || 0;
  if (!force && Date.now() - last < 5 * 60 * 1000) return;
  quoting = (async () => {
    const out = {};
    const errors = [];
    const coins = [...new Set(hs.filter((h) => h.kind === 'crypto' && COINS[h.symbol]).map((h) => h.symbol))];
    if (coins.length) {
      try {
        const ids = coins.map((c) => COINS[c]).join(',');
        const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`);
        if (!r.ok) throw new Error(`crypto prices failed (${r.status})`);
        const j = await r.json();
        for (const c of coins) {
          const d = j[COINS[c]];
          if (d?.usd) out[c] = { price: d.usd, prev: d.usd_24h_change != null ? d.usd / (1 + d.usd_24h_change / 100) : null, t: Date.now() };
        }
      } catch (err) { errors.push(err.message); }
    }
    const key = s.settings.finnhubKey?.trim();
    const stocks = [...new Set(hs.filter((h) => h.kind !== 'crypto').map((h) => h.symbol))];
    if (key && stocks.length) {
      // Free plan: 60 calls/minute, plenty for a personal portfolio.
      await Promise.all(stocks.map(async (sym) => {
        try {
          const r = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(sym)}&token=${encodeURIComponent(key)}`);
          if (r.status === 401 || r.status === 403) throw new Error('the Finnhub key was refused');
          if (!r.ok) throw new Error(`stock prices failed (${r.status})`);
          const j = await r.json();
          if (j.c) out[sym] = { price: j.c, prev: j.pc || null, t: Date.now() };
        } catch (err) { if (!errors.includes(err.message)) errors.push(err.message); }
      }));
    }
    update((st) => {
      st.cache.quotes = { ...(st.cache.quotes || {}), ...out };
      st.cache.quotesAt = Date.now();
      st.cache.quoteError = errors.length && !Object.keys(out).length ? `Prices: ${errors[0]}` : '';
    }, { fromSync: true });
  })().finally(() => { quoting = null; });
  return quoting;
}

// ---------- Robinhood import ----------
// Opens Robinhood's account activity reports: the app on a phone, robinhood.com on a computer.
export const RH_REPORTS = 'https://applink.robinhood.com/account_activity_reports';
export const RH_HELP = 'https://robinhood.com/us/en/support/articles/reports-and-statements/';
// Robinhood has no public API that outside apps may use to read a portfolio, so we read the
// "Account activity" CSV report that Robinhood lets you download.
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const parseDate = (s) => {
  const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return new Date(+(m[3].length === 2 ? `20${m[3]}` : m[3]), +m[1] - 1, +m[2]);
  const d = new Date(s);
  return isNaN(d) ? null : d;
};

// Returns { holdings, dividends, trades, from, to } computed from the activity report.
export function readRobinhoodCSV(text) {
  const rows = parseCSV(text.replace(/^\uFEFF/, ''));
  const head = rows.findIndex((r) => r.some((x) => /trans code/i.test(x)));
  if (head < 0) throw new Error('This doesn’t look like a Robinhood account activity report (no “Trans Code” column).');
  const cols = rows[head].map((x) => x.trim().toLowerCase());
  const col = (name) => cols.indexOf(name);
  const I = { date: col('activity date'), inst: col('instrument'), desc: col('description'), code: col('trans code'), qty: col('quantity'), price: col('price'), amount: col('amount') };
  if (I.inst < 0 || I.code < 0 || I.qty < 0) throw new Error('The report is missing the Instrument, Trans Code or Quantity column.');
  const tx = rows.slice(head + 1).map((r) => ({
    date: parseDate(r[I.date]), sym: (r[I.inst] || '').trim().toUpperCase(), desc: r[I.desc] || '', code: (r[I.code] || '').trim().toUpperCase(),
    qty: Math.abs(num(r[I.qty])), price: Math.abs(num(r[I.price])), amount: num(r[I.amount]),
  })).filter((t) => t.code && t.date);
  tx.sort((a, b) => a.date - b.date); // the report lists newest first
  const pos = {};
  let dividends = 0, trades = 0;
  const P = (sym) => (pos[sym] ||= { shares: 0, cost: 0, last: 0 });
  for (const t of tx) {
    if (t.code === 'CDIV' || t.code === 'MDIV' || t.code === 'DIV') { dividends += Math.max(0, t.amount); continue; }
    if (!t.sym) continue;
    const p = P(t.sym);
    if (t.price) p.last = t.price;
    if (t.code === 'BUY') { p.shares += t.qty; p.cost += Math.abs(t.amount) || t.qty * t.price; trades++; }
    else if (t.code === 'SELL') {
      const avg = p.shares ? p.cost / p.shares : 0;
      p.shares -= t.qty; p.cost -= avg * t.qty; trades++;
      if (p.shares < 1e-6) { p.shares = 0; p.cost = 0; }
    } else if (['SPL', 'SPR', 'REC', 'ACATI', 'SXCH', 'SOFF', 'MRGS'].includes(t.code) && t.qty) {
      // splits and transfers in add shares at no extra cost; reverse splits/mergers come as a removal + new line
      if (/reverse|removal|exchange.*out/i.test(t.desc)) p.shares = Math.max(0, p.shares - t.qty); else p.shares += t.qty;
    } else if (['ACATO', 'SLIP'].includes(t.code) && t.qty) {
      const avg = p.shares ? p.cost / p.shares : 0;
      p.shares = Math.max(0, p.shares - t.qty); p.cost -= avg * t.qty;
    }
  }
  const holdings = Object.entries(pos).filter(([, p]) => p.shares > 1e-6).map(([sym, p]) => ({
    symbol: sym, shares: +p.shares.toFixed(6), cost: p.shares ? +(p.cost / p.shares).toFixed(4) : 0, price: p.last, kind: isKnownCoin(sym) ? 'crypto' : 'stock',
  }));
  return { holdings, dividends, trades, from: tx[0]?.date, to: tx[tx.length - 1]?.date };
}

export function applyRobinhood(result, mode = 'replace') {
  update((s) => {
    const keep = mode === 'replace' ? s.holdings.filter((h) => !h.id.startsWith('rh-')) : s.holdings;
    const byId = new Map(keep.map((h) => [h.id, h]));
    for (const h of result.holdings) {
      const id = `rh-${h.symbol}`;
      byId.set(id, { ...(byId.get(id) || {}), id, ...h, account: 'Robinhood' });
    }
    s.holdings = [...byId.values()];
    s.settings.rhImported = Date.now();
    s.settings.rhGuide = { step: 1, updating: false, requested: 0 };
  });
  refreshQuotes(true);
}

// ---------- holdings from the browser extension (see extension/) ----------
// Any script on the page could post such a message, so everything is checked here and nothing is
// saved until the user confirms the preview.
export function readExtensionHoldings(msg) {
  if (msg?.v !== 1 || msg.broker !== 'robinhood' || !Array.isArray(msg.holdings) || msg.holdings.length > 500) throw new Error('The extension sent something this dashboard can’t read. Update both and try again.');
  const SYM = /^[A-Z0-9.\-]{1,12}$/;
  const amount = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const bySym = new Map();
  for (const h of msg.holdings) {
    if (!SYM.test(h?.symbol) || !amount(h.shares) || !h.shares || !amount(h.price) || !amount(h.cost)) throw new Error('The extension sent a holding with a missing number, so nothing was imported.');
    const kind = ['stock', 'crypto'].includes(h.kind) ? h.kind : isKnownCoin(h.symbol) ? 'crypto' : 'stock';
    bySym.set(h.symbol, { symbol: h.symbol, shares: h.shares, cost: h.cost, price: h.price, kind });
  }
  if (!bySym.size) throw new Error('The extension found no holdings.');
  const holdings = [...bySym.values()];
  const skipped = (Array.isArray(msg.skipped) ? msg.skipped : []).filter((s) => SYM.test(s));
  // Robinhood holdings saved here that weren't on the page: sold, or shown somewhere else.
  const missing = getState().holdings.filter((h) => fromRobinhood(h) && !bySym.has(h.symbol) && !skipped.includes(h.symbol));
  return { holdings, skipped, missing };
}
// Imported ones, plus coins the user added by hand because the CSV report has no crypto.
const fromRobinhood = (h) => h.id.startsWith('rh-') || /^robinhood$/i.test((h.account || '').trim());

export function applyExtensionHoldings({ holdings, missing }, removeMissing) {
  update((s) => {
    const got = new Set(holdings.map((h) => h.symbol));
    const gone = new Set(removeMissing ? missing.map((h) => h.id) : []);
    const old = new Map(s.holdings.map((h) => [h.id, h]));
    s.holdings = [
      ...s.holdings.filter((h) => !gone.has(h.id) && !(fromRobinhood(h) && got.has(h.symbol))),
      ...holdings.map((h) => ({ ...(old.get(`rh-${h.symbol}`) || {}), id: `rh-${h.symbol}`, ...h, account: 'Robinhood' })),
    ];
    s.settings.rhImported = Date.now();
    s.settings.rhGuide = { step: 1, updating: false, requested: 0 };
  });
  refreshQuotes(true);
}

// ---------- bills ----------
const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
// Next date a bill is due, skipping the current month once it is marked paid.
export function nextDue(b, now = new Date()) {
  const at = (y, m) => new Date(y, m, Math.min(b.day, new Date(y, m + 1, 0).getDate()));
  let d = at(now.getFullYear(), now.getMonth());
  if (b.paid === ym(d)) d = at(now.getFullYear(), now.getMonth() + 1);
  return d;
}
export const billDays = (b, now = new Date()) => Math.round((nextDue(b, now) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
export const markPaid = (id) => update((s) => { const b = s.bills.find((x) => x.id === id); if (b) b.paid = ym(nextDue(b)); });
export const unpaidBills = () => getState().bills.map((b) => ({ b, due: nextDue(b), days: billDays(b) })).sort((a, b) => a.due - b.due);

// ---------- spending ----------
export function monthSpend(now = new Date()) {
  const key = ym(now);
  const list = getState().spend.filter((x) => (x.date || '').startsWith(key));
  const total = list.reduce((n, x) => n + (+x.amount || 0), 0);
  const byCat = {};
  for (const x of list) byCat[x.category] = (byCat[x.category] || 0) + (+x.amount || 0);
  const budget = +getState().settings.monthlyBudget || 0;
  const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return { list: list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0)), total, byCat, budget, left: budget - total, daysLeft: dim - now.getDate() + 1, today: isoDate(now) };
}
