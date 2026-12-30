// Apps BYTESTEIN can open by voice ("open YouTube", "launch Netflix", "go to my email").
// Quest doesn't let a web page start installed (native) Quest apps, so these are the web versions; they open in Quest Browser.
// BYTESTEIN's own sections (Files, Settings…) open inside the dashboard.

export const WEB_APPS = [
  { title: 'YouTube', url: 'https://www.youtube.com', icon: 'circle-play', alias: ['you tube', 'yt'] },
  { title: 'YouTube Music', url: 'https://music.youtube.com', icon: 'music', alias: ['youtube music'] },
  { title: 'Netflix', url: 'https://www.netflix.com', icon: 'film', alias: [] },
  { title: 'Prime Video', url: 'https://www.primevideo.com', icon: 'tv', alias: ['amazon prime', 'prime'] },
  { title: 'Disney+', url: 'https://www.disneyplus.com', icon: 'tv', alias: ['disney plus', 'disney'] },
  { title: 'Spotify', url: 'https://open.spotify.com', icon: 'headphones', alias: [] },
  { title: 'Twitch', url: 'https://www.twitch.tv', icon: 'monitor-play', alias: [] },
  { title: 'Discord', url: 'https://discord.com/app', icon: 'message-circle', alias: [] },
  { title: 'WhatsApp', url: 'https://web.whatsapp.com', icon: 'message-circle', alias: ['whats app', 'whatsapp web'], always: true,
    say: 'The best way is the WhatsApp app for Quest, from the Meta Horizon Store. Or pinch the button for WhatsApp Web.',
    note: 'Best: the official WhatsApp app for Quest. Get it free from the Meta Horizon Store, then open it from your Library and link it to your phone (WhatsApp on your phone → Linked devices). It runs as a window beside BYTESTEIN.\n\nOr WhatsApp Web, below: when it shows a QR code, choose "Log in with phone number" and type the code into WhatsApp on your phone (Linked devices → Link a device → Link with phone number instead).\n\nBYTESTEIN can open WhatsApp, but it can\'t read or send your WhatsApp messages: WhatsApp doesn\'t allow other apps to do that.' },
  { title: 'Telegram', url: 'https://web.telegram.org', icon: 'send', alias: [] },
  { title: 'Messenger', url: 'https://www.messenger.com', icon: 'message-circle', alias: ['facebook messenger'] },
  { title: 'Instagram', url: 'https://www.instagram.com', icon: 'camera', alias: ['insta'] },
  { title: 'TikTok', url: 'https://www.tiktok.com', icon: 'video', alias: ['tik tok'] },
  { title: 'Facebook', url: 'https://www.facebook.com', icon: 'users', alias: [] },
  { title: 'X', url: 'https://x.com', icon: 'at-sign', alias: ['twitter'] },
  { title: 'Reddit', url: 'https://www.reddit.com', icon: 'users', alias: [] },
  { title: 'LinkedIn', url: 'https://www.linkedin.com', icon: 'briefcase', alias: ['linked in'] },
  { title: 'Gmail', url: 'https://mail.google.com', icon: 'mail', alias: ['google mail', 'email', 'my email', 'mail'] },
  { title: 'Outlook', url: 'https://outlook.office.com/mail/', icon: 'mail', alias: ['hotmail', 'outlook mail'] },
  { title: 'Calendar', url: 'https://calendar.google.com', icon: 'calendar', alias: ['google calendar', 'my calendar'] },
  { title: 'Google Drive', url: 'https://drive.google.com', icon: 'folder', alias: ['drive'] },
  { title: 'Google Docs', url: 'https://docs.google.com', icon: 'file-text', alias: ['docs'] },
  { title: 'Google Sheets', url: 'https://sheets.google.com', icon: 'file-spreadsheet', alias: ['sheets'] },
  { title: 'Google Slides', url: 'https://slides.google.com', icon: 'presentation', alias: ['slides'] },
  { title: 'Word', url: 'https://www.office.com/launch/word', icon: 'file-text', alias: ['microsoft word', 'word online'] },
  { title: 'Excel', url: 'https://www.office.com/launch/excel', icon: 'file-spreadsheet', alias: ['microsoft excel', 'excel online'] },
  { title: 'PowerPoint', url: 'https://www.office.com/launch/powerpoint', icon: 'presentation', alias: ['power point', 'microsoft powerpoint'] },
  { title: 'Microsoft 365', url: 'https://www.office.com', icon: 'file-text', alias: ['office', 'office 365'] },
  { title: 'Canva', url: 'https://www.canva.com', icon: 'palette', alias: [] },
  { title: 'Google Maps', url: 'https://www.google.com/maps', icon: 'map', alias: ['maps', 'google map'] },
  { title: 'Google', url: 'https://www.google.com', icon: 'search', alias: ['google search'] },
  { title: 'Wikipedia', url: 'https://www.wikipedia.org', icon: 'book-open', alias: ['wiki'] },
  { title: 'Amazon', url: 'https://www.amazon.com', icon: 'shopping-cart', alias: [] },
  { title: 'Xbox Cloud Gaming', url: 'https://www.xbox.com/play', icon: 'gamepad-2', alias: ['xbox', 'xbox cloud', 'cloud gaming'] },
  { title: 'Meta Horizon', url: 'https://horizon.meta.com', icon: 'infinity', alias: ['horizon', 'meta horizon worlds', 'horizon worlds'] },
];

// BYTESTEIN's own sections
export const INTERNAL = [
  { title: 'Places', view: 'places', alias: ['360', '360 places', 'places', 'cities', 'world tour', 'travel', 'immersive places'] },
  { title: 'Timers', view: 'timers', alias: ['timer', 'my timers', 'clock', 'stopwatch'] },
  { title: 'Projects', view: 'projects', alias: ['my projects', 'ideas', 'my ideas', 'holograms'] },
  { title: 'Map', view: 'map', alias: ['the map', 'maps', 'my location'] },
  { title: 'Files', view: 'files', alias: ['my files', 'file manager', 'documents'] },
  { title: 'Weather', view: 'weather', alias: ['the weather', 'forecast', 'weather app'] },
  { title: 'Calendar', view: 'calendar', alias: ['my calendar', 'schedule', 'my schedule', 'calendar app'] },
  { title: 'Music', view: 'music', alias: ['my music', 'music player', 'playlists', 'my playlists'] },
  { title: 'Settings', view: 'settings', alias: ['setting', 'preferences'] },
  { title: 'Browser', view: 'browser', alias: ['web browser', 'internet'] },
  { title: 'Apps', view: 'apps', alias: ['app list', 'all apps', 'my apps'] },
  { title: 'Messages', view: 'messages', alias: ['inbox', 'my messages'] },
  { title: 'Reminders', view: 'reminders', alias: ['my reminders'] },
  { title: 'Memory', view: 'memory', alias: ['my memory'] },
  { title: 'Conversation', view: 'transcript', alias: ['chat history', 'transcript'] },
];

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9+ ]/g, ' ').replace(/\s+/g, ' ').trim();

/** "open YouTube please" -> the app name said, or null when it isn't an open command. */
export function openCommand(text) {
  const m = /^\s*(?:(?:hey |ok |okay )?(?:byte\w*|bite\w*)[\s,]+)?(?:can you |could you |please )?(?:open|launch|start|run|go to|take me to|show me|bring up|pull up)\s+(?:up\s+)?(?:the\s+|my\s+)?(.+?)(?:\s+(?:app|application|website|site))?(?:\s+(?:please|for me|now))?\s*[.!?]*\s*$/i.exec(text);
  if (!m) return null;
  const name = norm(m[1]).replace(/\b(app|application|website|site|please)\b/g, '').trim();
  return name || null;
}

/** Finds the app for a spoken name: exact title or alias first, then a close match. */
export function findApp(name) {
  const n = norm(name);
  if (!n) return null;
  const all = [...INTERNAL.map((a) => ({ ...a, internal: true })), ...WEB_APPS];
  const keys = (a) => [norm(a.title), ...a.alias.map(norm)];
  let hit = all.find((a) => keys(a).includes(n));
  if (hit) return hit;
  const compact = n.replace(/ /g, '');
  hit = all.find((a) => keys(a).some((k) => k.replace(/ /g, '') === compact));
  if (hit) return hit;
  // close match: one small speech-recognition slip ("you tub", "netflicks")
  let best = null, bestD = Infinity;
  for (const a of all) for (const k of keys(a)) {
    const d = lev(k.replace(/ /g, ''), compact);
    const limit = k.length <= 4 ? 0 : k.length <= 8 ? 1 : 2;
    if (d <= limit && d < bestD) { best = a; bestD = d; }
  }
  return best;
}

function lev(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return dp[b.length];
}
