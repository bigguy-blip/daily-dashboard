# Daily Dashboard Importer

A browser extension that fills the dashboard from apps you are already signed in to. No Google Client ID, no Microsoft app registration, no files. It works in Chrome and Edge on a computer.

## Install or update
1. Download [extension.zip](../extension.zip) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. First time: click **Load unpacked** and choose the unzipped `extension` folder. Updating: replace the files in the folder you loaded before, then click the round arrow on the extension's card. Keeping the same folder keeps your settings.
4. Click the puzzle icon in the toolbar and pin **Daily Dashboard Importer**.

## Use
1. Open your dashboard, click the icon and turn on your apps. Chrome asks you to allow those sites.
2. Click **Update everything now**. It reads each app that is on, one after another, in one tab behind a small grey dot in the tab strip.
3. Your apps are in the dashboard. From then on, while the dashboard is open, apps you have open update about every 5 minutes and the others every 15 minutes. Closing the dashboard closes the dot. To stop it, turn off **Refresh in the background**.

On any other website, the icon saves the page, or the text you selected, as a task.

## What it reads
| App | Page | What it takes |
|---|---|---|
| Gmail, Outlook mail | Inbox, first page | Sender, subject, preview line, date, unread |
| Google Calendar, Outlook Calendar | The days on screen | Title, date and time |
| Google Tasks, Microsoft To Do (Planned) | Open tasks | Title and due date |
| Google Classroom | To-do: Assigned and Missing | Title, class and due date |
| Slack (app.slack.com) | Sidebar | Names of unread direct messages, mentions and channels, with Slack's counts |
| Microsoft Teams | Chat list | Unread chats and channels: name, start of the last message, time, and the Activity count |
| Canvas (`*.instructure.com`) | Dashboard to-do list | Title, class and due date |
| Robinhood | Investing | Symbol, shares, price, average cost |

## Privacy
- It reads what is on the page. It never reads passwords, cookies, sign-in tokens or the body of an email.
- It can only see the sites you turned on, plus a page where you click its icon.
- It opens the apps you turned on in the tab behind the dot, and never opens Robinhood by itself.
- It sends nothing outside your browser. If you use the dashboard's device sync, calendars and tasks go to your own Drive or OneDrive like the rest. Mail and chats do not.

## Known limits
- Slack and Teams: only what their list shows on screen is read, and no conversation is opened. Slack updates the workspace you had open last. The desktop apps can't be read. Visiting them behind the dot may show you as online for a moment. If you'd rather it didn't, leave them off.
- Extensions don't run on phones.
- It reads only. Finishing a task in the dashboard hides it there, so finish it in the app too.
- Pages need to be in English. If a site changes its layout, that app stops updating until `collect.js` is fixed. The dashboard keeps the last good data.
- Schools and workplaces can block extensions or outside tools. Leave an app off if yours doesn't allow this. The extension doesn't try to get around a block.
- If you also sign in to Google or Microsoft inside the dashboard, that is used instead and nothing shows twice. If that sign-in hasn't worked for a day, the extension's data is shown until it does.
- Robinhood: only the account on the page is read, options aren't included, and rows whose numbers don't add up are left out and named.
