# Daily Dashboard

One customizable page for tasks, email, reminders, your calendar and your finances. It's an installable web app (a PWA), so the same app runs on Mac, iPhone, iPad, Windows and Android.

## Try it now
Open **Dashboard-preview.html** in any browser. Tasks, reminders, the calendar, customization and .ics calendar import all work, and sample email/calendar data is shown. Signing in to Gmail or Outlook needs the hosted version, because Google and Microsoft only allow sign-in from a real web address.

## Host it (free) to use on every device
This repo is a static site with no build step. Any static host works:
- **GitHub Pages**: this repo already is set up for it.
- **Netlify Drop**: drag this folder onto https://app.netlify.com/drop.
- **Locally**: `npx http-server .` and open http://localhost:8080.

### Install it like an app
- **iPhone/iPad (Safari)**: Share → Add to Home Screen.
- **Android (Chrome)**: menu ⋮ → Install app.
- **Mac/Windows (Chrome or Edge)**: install icon in the address bar. **Mac Safari**: File → Add to Dock.

## Connecting your apps
Open **Connections** in the dashboard. Each card has step-by-step setup.

| App | How it connects | Setup needed |
|---|---|---|
| Gmail, Google Calendar, Google Tasks | Google sign-in | A free Google OAuth Client ID, about 5 minutes |
| Outlook / Hotmail / Microsoft 365 mail + calendar, Microsoft To Do | Microsoft sign-in | A free Microsoft app registration, about 5 minutes |
| Apple / iCloud Calendar | Public calendar link or .ics file | None |
| Apple Reminders | A free Apple Shortcut hands them over (Apple offers no web access) | A 3-minute Shortcut, steps in the app |
| Canvas, school, team or any other calendar | .ics link or file | None |
| Robinhood | A 3-step guide in Finances opens Robinhood's report page, tells you what to pick, reminds you when the report should be ready, and imports the CSV (Robinhood offers no read API to outside apps) | None |
| Gmail, Google Calendar, Google Tasks, Google Classroom, Outlook mail and calendar, Microsoft To Do, Slack, Microsoft Teams, Canvas and Robinhood, without any keys | The [browser extension](extension/README.md) reads them from pages you are signed in to and hands them to the dashboard. Computer only | Load the extension once |
| Live stock prices | Free Finnhub API key (crypto prices need nothing) | A 1-minute sign-up |

All data stays on the device in the browser's storage. Mail and chats read by the extension stay on the computer that read them; calendars and tasks from it join device sync if you use it. The dashboard only talks to Google and Microsoft directly, plus the price services (Finnhub for stocks, CoinGecko for crypto), which receive only ticker symbols.

## Sync across devices
Turn it on in Connections after connecting Google or Microsoft. Tasks, reminders, events, email rules, calendar links, Apple Reminders and settings are saved as one small file in a private app folder in your own Google Drive or OneDrive, and merged change by change, so edits on two devices never overwrite each other. It's free and no other server is involved.

## Features
- **Today view**: switch to Today at the top for one ranked list of what's happening now, overdue and due tasks, upcoming events, reminders and emails that need a reply, next to today's schedule. The same ranking shows as the "Today's priorities" widget.
- **Tasks**: your own tasks plus Google Tasks, Microsoft To Do and Apple Reminders in one list. Quick add with plain language (`Lab report fri 5pm !high #school`), types (assignment / work / personal), priorities, due dates, overdue tracking, optional reminder when due, filters and sorting.
- **Email**: inboxes from every connected account merged, auto-sorted into Action needed, School, Work, Finance, Personal, Social, Updates and Promotions. Sort by importance, date, unread or sender. Change an email's category and a rule is saved so that sender always goes there. "Make task" turns an email into a task and guesses the due date.
- **Reminders**: one-time or repeating (daily, weekdays, weekly, monthly), with notifications. 📲 saves any reminder to the phone or computer's own calendar with an alert, so it fires even when the dashboard is closed.
- **Calendar**: month view with every connected calendar plus task due dates, a day agenda, and events you add yourself (optionally saved to your device calendar too).
- **Finances**: net worth across checking, savings, credit cards and loans; an investments list with live prices, today's change and total gain; Robinhood import that works out your holdings and average cost from your buys, sells and splits; monthly bills with due dates, autopay and "Paid" (bills due within 2 days show in Today's priorities); spending log with a monthly budget, daily allowance and category totals. 👁️ hides all amounts on that device.
- **Customize**: show, hide, reorder and widen widgets; five color palettes (Golden, Moody purple, Vibrant pink, Red and orange, Calm blue) in the Colors menu at the top; week start; 24-hour clock; backup and restore to move data between devices.
- **Voice assistant**: tap the small flower at the bottom left and talk, or type. It adds tasks, reminders, events and spending, checks tasks off, opens blooms, and answers questions such as "what's due today?" out loud. Turn on hands-free to say "Hey Dashboard" (or any name you give it) instead of tapping, and pick which of your device's voices it uses. It follows set phrases with rules in `js/assistant.js`, so it costs nothing and is not an AI chat.
- Works offline once loaded. Keyboard: `N` new task, `/` jump to quick add.

## Adding another app later
Each connection is a small module in `js/integrations/` with `connect()`, `disconnect()` and `parts` (`emails`, `events`, `tasks`) that return data in a shared format, registered in `js/sync.js`. Adding Yahoo, Todoist, Notion and so on means writing one more module.

## Known limits
- Hands-free listening works on a computer in Chrome, only while the dashboard is on screen. In Chrome 139 or later the speech can be recognized on the computer itself; otherwise the browser sends what the microphone hears to its maker's speech service, and the dashboard asks before turning that on. On phones, tap the flower to talk. Voice isn't available in iPhone apps added to the Home Screen; use Safari or type.
- Google sign-ins in web apps last one hour; the dashboard renews it on your next tap. Microsoft sign-ins renew on their own for about a day, then need a Reconnect.
- Apple reminders ticked off in the dashboard are hidden everywhere but must also be ticked off in Reminders.
- Notifications while the app is fully closed need a push server, so use 📲 (device calendar) for must-not-miss alerts.
- Robinhood holdings update when you import a new report or use the Chrome extension; the report must start from your first buy to get share counts right. Crypto and options aren't in that report, so add coins by hand or use the extension, which reads coins too.
- iCloud blocks websites from reading calendar links directly. Import the .ics file, or set a CORS proxy in Connections.
- Repeating events from .ics files support the common patterns (daily, weekly with days, monthly, yearly); time zones in .ics files are read as your local time.
