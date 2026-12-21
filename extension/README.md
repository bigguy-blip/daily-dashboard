# Daily Dashboard Importer

A Chrome extension that brings your Robinhood holdings into the dashboard without a file. It works in Chrome (and Edge) on a computer.

## Install
1. Download and unzip the extension folder.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped `extension` folder.
4. Click the puzzle icon in the toolbar and pin **Daily Dashboard Importer**.

## Use
1. Sign in to Robinhood and open your **Investing** page (robinhood.com/account/investing). Click the extension's icon.
2. Open your dashboard and click the icon there, then **Bring them in**. Check the list and confirm.
3. Optional: click **Update automatically from now on** and allow the two sites. After you confirm the first automatic update, looking at your Robinhood holdings is all it takes.

The dashboard has to be the hosted version. `Dashboard-preview.html` opened from disk can't receive holdings.

## What it can and can't see
- It reads the holdings table shown on the page: symbol, shares, price and average cost. It makes no requests to Robinhood and never reads passwords, cookies or sign-in tokens.
- Until automatic updates are on, it can only see a tab at the moment you click its icon there. With them on, it can read robinhood.com and your dashboard's site, nothing else.
- It never opens or reloads Robinhood by itself. It reads pages you open.
- The extension sends nothing outside your browser. The dashboard then treats the holdings like any others, including device sync if you use it.

## Known limits
- Only the account shown on the page is read. Options aren't included.
- Each row is checked: shares × price has to match the value Robinhood shows. Rows that don't match are left out and named.
- If Robinhood redesigns the page, reading may stop working until `reader.js` is updated. The CSV import in Finances still works.
