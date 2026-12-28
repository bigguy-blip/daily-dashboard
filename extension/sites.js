// The apps this extension can read, besides Robinhood. Shared by the popup and the background worker.
// `pages` are the addresses worth reading, `open` is the page "Update everything now" visits.
const SITES = [
  { id: 'robinhood', name: 'Robinhood', what: 'Holdings', origins: ['https://robinhood.com/*'], pages: /^https:\/\/robinhood\.com\/account(\/|$|\?)/, home: 'https://robinhood.com/account/investing' },
  { id: 'gmail', name: 'Gmail', what: 'Inbox', origins: ['https://mail.google.com/*'], pages: /^https:\/\/mail\.google\.com\/mail\//, open: 'https://mail.google.com/mail/u/0/#inbox' },
  { id: 'gcal', name: 'Google Calendar', what: 'Events', origins: ['https://calendar.google.com/*'], pages: /^https:\/\/calendar\.google\.com\/calendar\/(?!.*\/r\/(tasks|settings|eventedit))/, open: 'https://calendar.google.com/calendar/u/0/r/month' },
  { id: 'gtasks', name: 'Google Tasks', what: 'Tasks', origins: ['https://tasks.google.com/*'], pages: /^https:\/\/tasks\.google\.com\//, open: 'https://tasks.google.com/' },
  { id: 'classroom', name: 'Google Classroom', what: 'Assignments', origins: ['https://classroom.google.com/*'], pages: /^https:\/\/classroom\.google\.com\/(u\/\d+\/)?a\/(not-turned-in|missing)/, open: 'https://classroom.google.com/u/0/a/not-turned-in/all' },
  { id: 'outlook', name: 'Outlook mail', what: 'Inbox', origins: ['https://outlook.live.com/*', 'https://outlook.office.com/*', 'https://outlook.office365.com/*', 'https://outlook.cloud.microsoft/*'], pages: /^https:\/\/outlook\.[a-z0-9.]+\/mail\//, open: 'https://outlook.live.com/mail/0/inbox' },
  { id: 'outcal', name: 'Outlook Calendar', what: 'Events', origins: ['https://outlook.live.com/*', 'https://outlook.office.com/*', 'https://outlook.office365.com/*', 'https://outlook.cloud.microsoft/*'], pages: /^https:\/\/outlook\.[a-z0-9.]+\/calendar\//, open: 'https://outlook.live.com/calendar/0/view/month' },
  { id: 'todo', name: 'Microsoft To Do', what: 'Tasks', origins: ['https://to-do.live.com/*', 'https://to-do.office.com/*', 'https://to-do.microsoft.com/*'], pages: /^https:\/\/to-do\.(live|office|microsoft)\.com\/tasks\/planned/, open: 'https://to-do.live.com/tasks/planned' },
  { id: 'slack', name: 'Slack', what: 'Unread messages', origins: ['https://app.slack.com/*'], pages: /^https:\/\/app\.slack\.com\/client(\/|$|\?)/, open: 'https://app.slack.com/client' },
  { id: 'teams', name: 'Microsoft Teams', what: 'Unread messages', origins: ['https://teams.microsoft.com/*', 'https://teams.cloud.microsoft/*', 'https://teams.live.com/*'], pages: /^https:\/\/teams\.(microsoft\.com|cloud\.microsoft|live\.com)\/(v2\/?)?([?#].*)?$/, open: 'https://teams.microsoft.com/v2/' },
  { id: 'canvas', name: 'Canvas', what: 'To-do list', origins: ['https://*.instructure.com/*'], pages: /^https:\/\/[a-z0-9-]+\.instructure\.com\/(\?.*|#.*)?$/ },
];
const siteFor = (url) => SITES.find((s) => s.pages.test(url || '')) || null;
