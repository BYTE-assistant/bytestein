# What is real, and what the platform blocks

The specification requires every feature to be either implemented and tested, or documented with the exact external
dependency that prevents it. This page is that record.

Status key: **Done** means implemented and tested in this environment. **Done (needs headset)** means implemented
against the platform API but not yet run on a Quest. **Limited** means partly blocked by the platform, with the
reason. **Blocked** means not possible for any app of this kind; the interface says so instead of faking it.

## Architecture decision: WebXR instead of Unity

The spec prefers Unity + Meta XR SDK. Unity could not be used to build this: no Unity editor, license or Android
build toolchain was available, and no headset was attached. BYTESTEIN was therefore built as a **WebXR mixed-reality
app** (Three.js) that runs in Quest Browser and installs as a standalone Quest APK through Meta's official PWA
packaging. Meta documents passthrough, hand tracking and plane/mesh detection for this route in its
[WebXR mixed-reality docs](https://developers.meta.com/horizon/documentation/web/webxr-mixed-reality/).

The backend (AI, voice, email, calendar, Office, Canva) is identical either way. A later Unity client could reuse
the server unchanged through the same HTTP API.

## Interface

| Feature | Status | Notes |
|---|---|---|
| Layout matching the reference | Done | Each panel is placed from the reference image's pixel coordinates, then projected onto a curved surface around you. |
| Light and dark mode, schedule, saved preference | Done | Settings → Appearance. |
| 3D particle sphere | Done | 11,000 GPU particles. Reacts to listening, thinking, speaking, sleep, pointer, gaze (head tracking) and hands. |
| Rotating globe with position marker | Done | Uses the real location when permitted. |
| Floating headset model | Done | Procedural 3D model (no Meta assets used). |
| Glass blur over the real world | **Blocked** | Passthrough is composited by the headset and is invisible to apps, so nothing can blur it. Panels use frosted, semi-opaque glass with reflections instead. |

## Headset data

| Data | Status | Source and limits |
|---|---|---|
| Time and date | Done | Device clock. |
| Microphone status and live waveform | Done | Web Audio analyser on the real mic stream. |
| Passthrough status | Done (needs headset) | WebXR `immersive-ar` session support and state. |
| Head and hand tracking | Done (needs headset) | WebXR viewer pose and `hand-tracking`. Pinch selects. |
| Battery percentage and charging | Done (needs headset) | Battery Status API. If Quest Browser doesn't expose it, the panel shows "unavailable"; no number is invented. The panel always says "Charging" or "Not charging". |
| Location | Done (live; tested in a desktop browser) | Live: the browser reports every new position as you move, with a fresh check every 30 s. The place name is looked up again after 250 m (at most every 15 s) via OpenStreetMap Nominatim, which was tested working. The Quest has no GPS and locates by Wi-Fi, so it needs Location Services on and Wi-Fi in range; accuracy varies. |
| Boundary | Handled, not removable | A web app can't turn off the Quest boundary. When Quest pauses the view at the boundary, BYTESTEIN keeps listening and talking, and the dashboard reappears in front of you on return. In the headset the dashboard follows you as you walk (Settings → Display). The boundary itself can only be turned off in the headset's developer settings. |
| Device model | Done | Identified from the browser's user agent (Quest 3 / 3S). |
| **Screen time for other apps** | **Blocked** | Quest system usage statistics aren't available to any third-party app, web or native. The panel shows genuine time spent in each BYTESTEIN section and says so. |
| Room understanding | Done (needs headset) | WebXR plane and mesh detection give semantic labels (table, wall, couch, ...) when you have set up your space. |

## Brain

| Brain | Status |
|---|---|
| Claude (`BYTESTEIN_BRAIN=claude`) | Done: tested with a simulated Claude API. Needs an Anthropic key. |
| Groq (`BYTESTEIN_BRAIN=groq`) | Done and **tested live**: conversation, PowerPoint creation, web research with sources, delete confirmation. No image understanding; free-plan rate limits apply (see SETUP 2b). |

## Camera AI ("What is in front of me?")

* **Passthrough is not camera access.** Passthrough is rendered by the system, and apps can't read those pixels.
* Recent Quest Browser versions on **Quest 3 and 3S** can offer the headset's passthrough cameras to web pages
  through the standard camera API, after you grant the "headset cameras" permission. Meta treats this as
  experimental, and availability depends on the headset software version. See the
  [Babylon.js forum discussion of WebXR camera passthrough support](https://forum.babylonjs.com/t/webxr-camera-passthrough-support/58274).
* BYTESTEIN captures **one still frame only when you ask** (for example "Byte, what is in front of me?"). It sends
  the frame to the AI for that one answer and then releases the camera. With the Groq brain the photo goes to Groq's
  vision model (`GROQ_VISION_MODEL`, default `qwen/qwen3.8-27b`; tested live: it described a room and read on-screen text
  word for word in under a second). Only the spoken answer stays in the conversation; the photo is not stored. Camera AI
  can be switched off under Settings → Privacy.
* If the camera isn't offered, BYTESTEIN answers from the room's plane and mesh labels where available, and says
  that it cannot see.

## Voice

| Feature | Status |
|---|---|
| Speech recognition | Done (Groq Whisper, tested live). Alternatives: OpenAI or Fish Audio. |
| Left panel: AI usage, weather, prayer times | Done | Replaces Screen Time (the Quest doesn't share other apps' usage with apps). **AI usage** shows what Groq itself reports in its response headers: requests left today (the free plan allows 100 a day for `openai/gpt-oss-120b`), tokens left this minute, and when the daily count refills. **Weather** from Open-Meteo for the live location. **Shia prayer times** (Ja'fari method, Leva Institute, Qom: Fajr 16°, Maghrib 4°, midnight halfway from sunset to Fajr) are calculated on the headset from the live location; checked against the `astral` astronomy library for Beirut, Najaf and London, within 1 minute. |
| Headset only, no computer | Done | Open the GitHub Pages address in Quest Browser and enter your Groq and Fish Audio keys once (saved only in the headset's browser). Brain, hearing, voice, "what's in front of me", PowerPoint, Word and Excel, memory, reminders and files all run on the headset. Gmail, Outlook, calendars, Canva and PDF reading need the BYTESTEIN server, because their sign-ins need a private server. Excel charts need the server too. |
| Dashboard follows you | Done | In the headset the whole dashboard (about 65° x 35°) fits in one view and follows your head smoothly, left/right and up/down; head movements under ~7° don't move it, and it slows while you point at a panel and stops while you touch or hold one. Settings → Display → Stays put turns this off. |
| Gemini brain (headset) | Done | Gemini Flash-Lite is the only AI on the headset: it answers, uses BYTESTEIN's tools (memory, reminders, Office files, opening apps), transcribes speech and answers camera questions. Facts are looked up on Wikipedia (Google Search isn't in Gemini's free plan; very recent news may be missing). If Gemini errors, BYTESTEIN retries once and then says so. Headset-only; the server still uses Groq or Anthropic. |
| Image making (headset) | Partly | "Make me a picture of…" calls Gemini's image model and saves the picture in Files/Images, then shows it. Gemini's free plan has no image quota (every image model answers 429), so it works only once billing is turned on for the key; until then BYTESTEIN says so instead of pretending. |
| Voice lock | Done | Settings → Voice: five setup sentences make a voiceprint (WavLM speaker-verification model running in the headset browser); every utterance, including the wake phrase, is checked against it and ignored if it doesn't match. Tested with two different voices: the stranger was ignored every time, the owner understood every time. Strictness adjustable; Forget my voice deletes it. |
| Music | Done (no key) | Your own YouTube / YouTube Music playlists, added by link: Music → Add playlist (paste or type, outside mixed reality), Paste link (reads a copied link, in the headset), or by opening …/bytestein/#playlist=<link>&name=<name>. YouTube's embedded player plays the whole playlist hidden on the page, so it plays inside mixed reality; song names come from the player. “Play my gym playlist”, “shuffle my music”, pause, resume, next, previous, stop, louder/quieter, “what song is this?”. Songs whose owners block playback outside YouTube are skipped; private playlists can't play (Public or Unlisted only). Music ducks while you speak and while BYTESTEIN answers. Playing any song by name was removed with the YouTube key: free keyless YouTube search services were down or refused requests when tested. Tested with a simulated YouTube player. |
| Ready-made playlists | Done | 17 playlists on every headset, said by name: My playlist; Latmiyas, Latmiyas Muharram 1448, Basim Karbalaei; Anime mix (40 songs, shuffled), Black Clover, My Hero Academia, Demon Slayer, Fullmetal Alchemist, Attack on Titan, Top anime openings; Focus, Lofi, Building and working, Workout, Nice songs, Top hits 2026. Anime lists are songs picked one by one (all checked as playable in other apps); the rest are public YouTube playlists. They can't be deleted; your own still can. |
| Timers | Done | “Set a timer for 10 minutes (for the pasta)”, “how long is left?”, “cancel the pasta timer”. Rings, shows and speaks on the second, also in sleep mode. The AI can set them too. |
| Browser on the headset alone | Done | Search: Wikipedia results plus a first row that opens the full Google results in Quest Browser. Pages: shown as easy-to-read text through Jina's free reader (r.jina.ai), Wikipedia directly as a backup; a page neither can read shows a button to open it in Quest Browser instead of an error. |
| Songs that won't start | Fixed | The hidden YouTube player is now YouTube's minimum size (200 × 200, invisible) instead of 2 px. A song still loading after 6 s gets a second push; after 14 s BYTESTEIN says so and opens Music, where ▶ starts it (a tap always counts as permission for sound; a voice command doesn't in every browser). Not tried on a Quest. |
| Messages on the headset | Changed | “Open my messages” opens Gmail in Quest Browser (the mail summary needs the computer server). |
| Timers app | Done | Apps → Timers: live countdown rings, Cancel, quick buttons (1 min to 1 hour) and “Other time…”. Opens by itself when you set a timer by voice. |
| Coloured apps | Done | Every app in the Apps window has its own colour, like on a phone (YouTube red, WhatsApp green, Music pink, Weather blue…). Map and Places are in the grid too. |
| Faster answers | Done | Everyday questions and commands skip Gemini's thinking step (only files, research, maths and plans use it). If Gemini hasn't answered in 5 s, a second copy of the request is sent and the first answer wins; a “busy” error is retried at once. BYTESTEIN starts answering 0.6 s after you stop talking (was 0.75 s). |
| Lock mode survives pauses | Done | Opening the Quest menu or crossing the boundary no longer moves a locked dashboard back in front of you, and a hand making a fist can't move it. |
| Smoother | Done | 72 Hz instead of 90, the Quest's own resolution instead of 1.25×, stronger foveation. Text stays sharp because it is drawn at 3×. Not measured on a headset. |
| Layout reset | Done | Panels moved earlier go back to the picture's layout once; moving a panel by hand now needs a 1-second pinch on its glass; “reset the layout” puts everything back. |
| AI controls everything | Done | Gemini's ui_action now covers every control: themes, sleep, lock/unlock, recenter, every window (Apps, Browser, Files, Settings, Calendar, Weather, Music, Map, Places, To-do), folders, editing the newest presentation, back/close/scroll, map zoom, leaving or changing a 360° place, music (play a playlist, pause, resume, next, previous, stop, volume), slides, microphone. So any wording works, not only the fixed phrases. |
| Pictures without a paid plan | Done (needs testing at home) | If Gemini can't make the picture (its free plan doesn't), BYTESTEIN uses Pollinations (free, no key): one picture every 45 seconds per internet connection, waits once if asked to. Tested with a simulated answer: my cloud machine shares its connection, so the real service always said "wait". |
| Places | Done | Places window (Apps → Places, “where can I go”, “somewhere nice”): about 90 cities, holy places and landmarks to tap. Any other place still works by name. |
| My playlist | Done | Built in on every headset: You Say Run (My Hero Academia), سفرة إلى الله (Haidar Al-Baiyati), departure! (Hunter x Hunter, “you can fly away”), The End of the World (Sienna Spiro, Avengers: Doomsday, 1 hour). Videos found on YouTube by name. |
| Lock mode | Done | “Byte, go in lock mode” / “lock it here” keeps the dashboard fixed in the room so you can walk up to it and touch it with your fingers; a small lock shows in the BYTESTEIN capsule. “Unlock” / “follow me” makes it follow you again. Same as Settings → Dashboard → Stays put. |
| Hands control | Done | Tap with a fingertip or pinch while pointing. Pinch and hold the glass of any panel or window (not a button) to pick it up, move your hand, open your fingers to drop it there; it stays upright and turned towards you and its place is remembered. Pinch and drag up/down on a window to scroll. Controllers still work the same. Tested here with simulated input; not on a headset. |
| Edit presentations by hand | Done | Files → a presentation → Edit slides, or “Byte, edit my presentation”. Shows the slide in its colours; tap any title or point to change it (you say the new words), arrows to reorder points, bin to delete, + Add a point, + New slide, Duplicate, Move earlier/later, Delete slide, Colours (3 themes), Undo. Voice too: next/previous slide, slide 3, change the title to …, add a point …, new slide called …, delete this slide, undo, change the colours. Every change rebuilds the real .pptx in the same file (checked by opening it with python-pptx). Only presentations BYTESTEIN made can be edited (it keeps their slide content); text is changed by voice because there's no keyboard in the headset. |
| Live map | Done | “Byte, show me where I am” / “where am I?” / “zoom in on my location”, or tapping the Location panel, opens the Map: OpenStreetMap's colour map flies smoothly from the whole world down to street level (about 4 s, eased), with a pulsing blue dot and an accuracy circle. It follows you live: each new position glides the map along. Zoom in / zoom out by voice or buttons, “Center on me”. Tiles come straight from tile.openstreetmap.org (no key, only while the map is open, at most 8 at a time) with the required © OpenStreetMap contributors credit. Tested here with the real tile server and a simulated position and walk. |
| Exact location | Done | The Location panel shows the building or compound you're in (when OpenStreetMap has it named), the street and number, the neighbourhood and city, and the coordinates to 5 decimals with the headset's accuracy (Quest locates by Wi-Fi: often ±10–50 m, sometimes more). The address is looked up again when you move 40 m (at most every 15 s, within OpenStreetMap's usage rules). Gemini also gets the address, so “where am I?” is answered with it. Tested with a simulated OpenStreetMap reply. |
| Day and night on the globe | Done | The Location globe's lit half faces the real sun (sun and moon positions from low-precision Astronomical Almanac formulas, about 1° accurate; checked against the 2026 solstices, equinox, Jan 3 full moon and Feb 17 new moon). A small sun and a moon showing its real phase circle the Earth with it; the globe still turns once every 80 s for show, and they turn with it so day and night stay true. The panel says Morning / Afternoon / Evening / Night where you are, with the next sunrise or sunset (from the forecast, read in your location's time zone) and the moon phase. |
| Immersive places | Done (needs Wikimedia reachable) | “Byte, take me to Paris” (or “I want to see the Eiffel Tower”, which goes through Gemini's visit_place tool) searches Wikimedia Commons for real 360° photos of the place, keeps only full 2:1 spherical photos that aren't maps, and wraps the best one all around you; the dashboard hides and a bar shows the place, the photo's author and licence, Next view and Home. “Another view”, “where am I?”, “take me home”; opening any window, or Goodnight, also brings you back. Keyless, headset-only. Tested with a simulated Commons search and a labelled test photo (orientation, filtering, commands); the real Commons search rate-limits the test machine, so live results weren't checked. Some places have no 360° photo on Commons; BYTESTEIN says so. |
| To-do list | Done | The bottom-left panel (where Messages was) shows today's to-do list, kept on the headset. Add, tick off, remove and read items by voice ("add buy milk to my list", "tick off milk", "what's on my list?") or by touch; the Good Morning briefing reads it. Ticked items drop off the next day. |
| WhatsApp | Partly | "Open WhatsApp" explains the official WhatsApp app for Quest and opens WhatsApp Web. Reading or sending WhatsApp messages isn't possible: WhatsApp offers no way for other apps to do it for personal accounts. |
| Controllers | Done | Point and pull the trigger, or touch a panel with the controller tip. With bare hands (controllers down) the dashboard comes within reach (about 55 cm): press with your fingertip, or point and pinch. Hold the grip on a panel for half a second to move it (thumbstick: nearer or farther); squeeze on empty space to bring the dashboard in front of you. Moved panels are remembered; Settings → Display → Reset layout puts them back. |
| Reply speed | Groq answers in about 0.6–1.3 s (`GROQ_REASONING_EFFORT=low`). Fish Audio speech is streamed: the voice starts about 0.5 s after the reply, instead of after the whole sentence (about 2 s) as before. Each voice stream uses a one-time link that expires after 60 s. |
| BYTESTEIN's voice | Done (Fish Audio, request verified by test; needs your key). Alternatives: OpenAI, or the headset's built-in voice. |
| Wake and sleep phrases | Done, **while BYTESTEIN is open**. It starts asleep; only "Good morning, Bytestein" wakes it, and "Goodnight, Bytestein" puts it back to sleep. While awake no wake word is needed. Web apps can't listen once closed, so there is no system-wide wake word. |
| Interruption, listening and speaking indicators | Done |
| Conversation history | Done. Settings → Privacy shows and clears it. |

## Assistant features

| Feature | Status | Requirement |
|---|---|---|
| Conversation in the "Mahdi Sir" persona | Done | Anthropic key |
| Good Morning briefing | Done | Uses only connected sources and names the missing ones. |
| Goodnight / sleep mode | Done | Dims the UI, stops background polling and camera use, keeps reminders. It never claims to power off the headset. |
| Gmail and Outlook: read, summarize, search, find unanswered mail, deadlines, attachments, drafts | Done | Google or Microsoft OAuth app |
| Sending mail | Done, **always asks first** | Same |
| Google and Microsoft calendars, tasks, reminders | Done; deletes ask first | Same |
| Word, PowerPoint, Excel and PDF files | Done (tested: files re-opened and rendered) | Anthropic key |
| Canva designs | Done | Canva developer app. A design is reported only once Canva confirms it. |
| Web research with sources | Done | Claude web search and fetch. Sources are listed as links. |
| Memory with delete controls | Done | Settings → Privacy |
| Files | Done | Server workspace, plus upload to Drive or OneDrive. |
| Browser | Done | Reader view inside BYTESTEIN, plus "open full page" in Quest Browser. |
| **Opening apps by voice** | Done | Say "open" and the name: "open YouTube", "launch Netflix", "go to my email". 35 web apps (YouTube, Netflix, Spotify, WhatsApp, Discord, Gmail, Office, Canva, Xbox Cloud Gaming…) open in a Quest Browser tab; BYTESTEIN's own sections (Files, Settings…) open in the dashboard. It answers instantly without asking the AI. Quest only opens a new tab after a tap, so if it blocks the tab BYTESTEIN shows one big button to pinch. |
| **Launching installed Quest apps and games** | **Blocked** | No API exists for a web page to start them (Meta forum reports agree). BYTESTEIN says so and tells you to open them from your Quest library. |
| **Phone messages (SMS, WhatsApp)** | **Blocked** | No authorized API. The Messages panel shows unread mail from connected Gmail and Outlook accounts. |

## Not yet done

* **Testing on real Quest 3 / 3S hardware.** None was available in the build environment. Everything marked
  "needs headset" was implemented against the platform APIs and checked in desktop Chromium.
* **Live runs against Google, Microsoft, Canva and Fish Audio.** These need your accounts and keys. The request
  formats are covered by tests with mocked services.
