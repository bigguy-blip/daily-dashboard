// Runs once in the Robinhood tab, only when the person opens the extension there.
// It reads the holdings table that is already on the screen. It makes no requests, and it never
// touches cookies, sign-in tokens or anything outside the table.
// The value of this file (its last expression) is what chrome.scripting.executeScript returns.
(() => {
  const text = (el) => (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const number = (s) => {
    const t = String(s || '').replace(/[\u2212\u2013]/g, '-');
    const m = t.match(/-?\s*\$?\s*(\d[\d,]*\.?\d*|\.\d+)/);
    if (!m) return NaN;
    const n = parseFloat(m[1].replace(/,/g, ''));
    return /^-/.test(m[0]) ? -n : n;
  };
  const COLUMNS = [['cost', /^(average|avg\.?) (cost|price)/i], ['shares', /^(shares|quantity|coins|amount)$/i], ['price', /^(last |current |market )?price$/i],
    ['equity', /^(equity|market value|value)$/i], ['symbol', /^(symbol|ticker)$/i]];

  // The cells of a row: go down past single wrappers until the content splits into columns.
  const cellsOf = (row) => {
    let el = row;
    for (;;) {
      const kids = [...el.children].filter((k) => shown(k) && text(k));
      if (kids.length === 1) el = kids[0];
      else return kids;
    }
  };

  // A header row is the smallest element holding "Average cost" together with shares and price.
  const headers = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.children.length > 3 || !COLUMNS[0][1].test(text(el)) || text(el).length > 20 || !shown(el)) continue;
    let row = el;
    let cols = null;
    for (let i = 0; i < 8 && row.parentElement && row !== document.body; i++) {
      row = row.parentElement;
      const cells = cellsOf(row);
      const names = cells.map((c) => COLUMNS.find(([, re]) => re.test(text(c)))?.[0] || null);
      if (['shares', 'price', 'cost'].every((n) => names.includes(n))) { cols = { cells, names }; break; }
    }
    if (cols && !headers.some((h) => h.row === row)) headers.push({ row, ...cols });
  }
  if (!headers.length) return { ok: false, reason: 'no-table' };

  const link = (a) => {
    const m = (a.getAttribute('href') || '').match(/\/(stocks|crypto)\/([A-Za-z0-9.\-]{1,12})(?:[/?#]|$)/);
    return m && { kind: m[1] === 'crypto' ? 'crypto' : 'stock', symbol: m[2].toUpperCase() };
  };
  // The heading above a table ("Stocks", "Crypto", "Options").
  const section = (row) => {
    for (let el = row, i = 0; el && el !== document.body && i < 5; el = el.parentElement, i++) {
      for (let p = el.previousElementSibling; p; p = p.previousElementSibling) {
        const m = text(p).match(/^(stocks|crypto|options)\b/i);
        if (m) return m[1].toLowerCase();
      }
    }
    return '';
  };

  const holdings = new Map();
  const skipped = new Set();
  let options = false;

  headers.forEach((h, n) => {
    const where = section(h.row);
    if (where === 'options') { options = true; return; }
    const next = headers[n + 1]?.row;
    const inTable = (el) => !h.row.contains(el) && !!(h.row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
      && (!next || !!(next.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING));

    // Rows are found through their stock or coin link. Without links, take what sits under the header with as many cells.
    const rows = [];
    let box = h.row.parentElement;
    while (box !== document.body && ![...box.querySelectorAll('a[href]')].some((a) => inTable(a) && link(a))) box = box.parentElement;
    for (const a of box.querySelectorAll('a[href]')) {
      const id = inTable(a) && shown(a) && link(a);
      if (!id) continue;
      let row = a;
      while (row.parentElement !== box && !row.parentElement.contains(h.row)
        && [...row.parentElement.querySelectorAll('a[href]')].every((x) => { const o = link(x); return !o || o.symbol === id.symbol; })) row = row.parentElement;
      if (!rows.some((r) => r.row === row)) rows.push({ row, ...id });
    }
    const symCol = h.names.indexOf('symbol');
    if (!rows.length && symCol >= 0) {
      box = h.row.parentElement;
      for (let i = 0; i < 3 && box && box !== document.body && !rows.length; i++, box = box.parentElement) {
        for (const el of box.querySelectorAll('*')) {
          if (!inTable(el) || !shown(el) || rows.some((r) => r.row.contains(el))) continue;
          const cells = cellsOf(el);
          const symbol = cells.length === h.cells.length ? text(cells[symCol]).toUpperCase() : '';
          if (/^[A-Z0-9.\-]{1,12}$/.test(symbol)) rows.push({ row: el, symbol, kind: where === 'crypto' ? 'crypto' : where === 'stocks' ? 'stock' : null });
        }
      }
    }

    const mid = (el) => { const r = el.getBoundingClientRect(); return [r.left, (r.left + r.right) / 2, r.right]; };
    for (const { row, symbol, kind } of rows) {
      const cells = cellsOf(row);
      const get = (name) => {
        const i = h.names.indexOf(name);
        if (i < 0) return NaN;
        if (cells.length === h.cells.length) return number(text(cells[i]));
        // A different number of cells: use the one that lines up with the column's heading.
        const at = mid(h.cells[i]);
        const best = cells.map((c) => [Math.min(...mid(c).map((x, k) => Math.abs(x - at[k]))), c]).sort((a, b) => a[0] - b[0])[0];
        return best && best[0] < 24 ? number(text(best[1])) : NaN;
      };
      const v = { shares: get('shares'), price: get('price'), cost: get('cost') };
      const equity = get('equity');
      const complete = v.shares > 0 && v.price >= 0 && v.cost >= 0;
      // Shares times price has to match the value Robinhood shows, or a column was misread.
      const adds = !h.names.includes('equity') || Math.abs(v.shares * v.price - equity) <= Math.max(0.02, equity * 0.02);
      if (complete && adds) holdings.set(symbol, { symbol, kind, ...v }); else skipped.add(symbol);
    }
  });

  for (const s of holdings.keys()) skipped.delete(s);
  if (!holdings.size && !skipped.size) return { ok: false, reason: options ? 'only-options' : 'no-rows' };
  return { ok: holdings.size > 0, reason: holdings.size ? '' : 'unreadable', holdings: [...holdings.values()], skipped: [...skipped], options };
})();
