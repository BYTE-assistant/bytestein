# BYTESTEIN setup guide: API keys, voice and installing on Quest

## 0. Quickest: on the headset alone, no computer

1. On the Quest, open **Quest Browser** and go to **https://byte-assistant.github.io/bytestein/**.
2. A form asks for your keys. Paste your **Groq** key, and optionally your **Fish Audio** key and voice code
   (the whole `fish.audio/m/...` address works too). They're saved only in this headset's browser and sent
   only to Groq and Fish Audio. Change or remove them any time in **Settings → Keys**.
3. Allow the microphone and location, press **Enter Mixed Reality**, and say **"Good morning, Bytestein."**

**Gemini is the whole brain.** Add your Gemini API key (from aistudio.google.com, it starts with `AIza` or `AQ.`)
in the keys form or **Settings → Keys → Edit keys**. Gemini (Flash-Lite) thinks, hears you (speech to text), sees through
the camera and makes pictures. No Groq key is needed. Facts are looked up on Wikipedia, because Google Search isn't part
of Gemini's free plan. Making pictures needs billing turned on for the Google key; until then BYTESTEIN says so.
If Gemini is busy, BYTESTEIN retries once, then says so.

**Only my voice (voice lock).** Settings → Voice → **Set up my voice**: read the five sentences aloud somewhere quiet.
From then on BYTESTEIN only answers that voice, including "Good morning, Bytestein". A speaker-recognition model
(WavLM, about 95 MB, downloaded once from Hugging Face) runs on the headset; recordings never leave it. Strictness:
Relaxed / Normal / Strict. **Forget my voice** deletes the voiceprint and turns the lock off.

This runs the brain, hearing, voice, "what's in front of me?", PowerPoint, Word and Excel, memory, reminders
and files on the headset. Gmail, Outlook, calendars, Canva, PDF reading and Excel charts need the server below,
because their sign-ins need a private server.

**Controllers:** point and pull the trigger, or touch a panel with the controller tip. With bare hands (controllers down) the dashboard comes within reach (about 55 cm): press with your fingertip, or point and pinch. Hold
the grip on a panel for half a second to move it (thumbstick: nearer or farther). Squeeze the grip on empty space to bring the
dashboard in front of you. **Settings → Display → Reset layout** puts every panel back. The dashboard follows your head smoothly (left, right, up and down) and fits in one view; **Settings → Display → Stays put** turns that off.

---

### Music (optional): a free YouTube key

BYTESTEIN finds songs with YouTube's search, which needs its own key (the Gemini key can't be used for it):

1. Go to console.cloud.google.com and sign in. Create a project (any name) if asked.
2. APIs & Services → Library → search “YouTube Data API v3” → Enable.
3. APIs & Services → Credentials → Create credentials → API key. Copy it (starts with `AIza`).
4. Recommended: Edit the key → API restrictions → Restrict key → YouTube Data API v3. Under Website restrictions add `https://byte-assistant.github.io/*`.
5. On the headset: Settings → Keys → Edit keys → YouTube key → Save.

The free quota is about 100 song searches a day. Then say “Byte, play Yellow by Coldplay” or “Byte, make me a playlist of chill Arabic songs”.

## With the server (everything, including mail and calendars)

Every key goes into **`.env` on the server** (copy `.env.example`). The headset never receives a key. It only
holds the pairing key you type once.

You can turn features on one at a time. Anything you leave unconfigured shows as "not connected" in the
interface; nothing is ever filled in with made-up data.

| Order | What | Unlocks | Cost |
|---|---|---|---|
| 1 | Pairing key + HTTPS address | Using it from the headset | free |
| 2 | Anthropic API key | Conversation, Office files, research, camera AI | pay per use |
| 3 | Groq API key | Speech recognition | free tier available |
| 4 | Fish Audio API key + voice | BYTESTEIN's own voice | free tier / paid |
| 5 | Google and/or Microsoft OAuth app | Email, calendar, tasks, cloud saving | free |
| 6 | Canva developer app | Canva designs | free |

---

## 1. Run the server

Python 3.11+.

```bash
cd bytestein
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
python -m server.main                              # serves http://localhost:8443
```

Open `http://localhost:8443` on the same computer to see the dashboard in 2D.

### Pairing key

Generate one and put it in `.env` as `BYTESTEIN_ACCESS_KEY`:

```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

The headset asks for it on first launch and sends it only as a request header. While it is unset, the API answers
**only this computer**, and requests arriving through a tunnel or proxy are refused.

### HTTPS address for the headset

The Quest only allows the microphone, camera and immersive mode on **HTTPS**. The most direct route is a
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/):

```bash
cloudflared tunnel --url http://localhost:8443         # quick test: prints a https://….trycloudflare.com URL
```

Quick-tunnel URLs change on every run, and OAuth sign-ins need a fixed address. Once it works, create a
**named tunnel** on your own domain, for example `https://bytestein.yourdomain.com`. Put that address in
`BYTESTEIN_PUBLIC_URL`. Tailscale Funnel works as well.

---

## 2. Anthropic (the assistant's intelligence)

1. Sign in at <https://platform.claude.com>, add billing, then open **API Keys → Create Key**.
2. Put it in `.env`:
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ```
   The server is a long-running service, so it uses an API key rather than a personal sign-in.

The default model is `claude-opus-5-6` at `medium` effort. Opus 5.6 requires your organization's standard
30-day data retention. If your organization has zero data retention, set `BYTESTEIN_CLAUDE_MODEL=claude-opus-5-5`.

`BYTESTEIN_CLAUDE_FALLBACKS=default` is on by default. If the model declines a request, Anthropic retries it on a
suitable fallback model on its side. Set it to `off` to disable this.

Web research uses Claude's built-in web search and needs no separate search key.

**Personality:** `BYTESTEIN_PERSONA=hero` (the default) gives BYTESTEIN a booming, fearless, All Might-style personality. `butler` switches to the calm JARVIS style. Either way it calls you `BYTESTEIN_USER_TITLE` (Mahdi Sir).

---

## 2b. Or: Groq as the brain (one key for brain and hearing)

Set `BYTESTEIN_BRAIN=groq` in `.env`. BYTESTEIN then uses your `GROQ_API_KEY` for the brain too, running
`openai/gpt-oss-120b` (change it with `GROQ_CHAT_MODEL`). It keeps the same personality, tools, confirmations and
memory, and researches the web with Groq's built-in browser search.

Compared with Claude:
* **No camera AI.** The Groq models can't see images, so BYTESTEIN never turns the camera on and says so when asked.
* **Less accurate.** In testing, it made correct, well-formatted PowerPoint files and found real news with
  sources, but it also added a wrong date and a made-up price. Check important facts.
* **Groq's free plan is small:** about 8,000 tokens a minute. BYTESTEIN sends only the tools each request
  needs and waits automatically when the limit resets within a few seconds. Even so, several requests in a row
  can hit the limit, and BYTESTEIN then tells you how long to wait. A paid Groq plan
  (console.groq.com, under billing settings) raises the limit a lot.

To switch back, add an Anthropic key and set `BYTESTEIN_BRAIN=claude`.

## 3. Groq (speech recognition)

1. Create a key at <https://console.groq.com/keys>.
2. Add `GROQ_API_KEY=gsk_...` to `.env`.

This runs Whisper (`whisper-large-v3-turbo`). It was tested end to end from this project: the spoken sentence
"Good morning, Byte. What is on my calendar today?" was transcribed correctly.

To use a different provider, set `BYTESTEIN_STT_PROVIDER` to `openai` (needs `OPENAI_API_KEY`) or `fish`.

---

## 4. Fish Audio (BYTESTEIN's voice)

The voice is not hardcoded. It is a voice ID you choose, and you can change it at any time without restarting.

### 4a. API key

1. Sign in at <https://fish.audio>.
2. Open your account's **API** section (developer / API keys page) and create an API key.
3. In `.env`:
   ```
   BYTESTEIN_TTS_PROVIDER=fish
   FISH_API_KEY=your_fish_key
   ```

### 4b. Choose or create the voice

* **Use an existing voice:** browse the voice library on fish.audio and open the voice you like. Its ID is the
  long code at the end of the page address, shown as `https://fish.audio/m/<voice-id>`.
* **Clone a custom voice:** create a new voice model on fish.audio from a clean recording (about a minute, one
  speaker, no music). When it finishes, copy its ID the same way.

Put the ID into `.env` as `FISH_VOICE_ID=...`, or set it on the headset under **Settings → Voice → Voice ID**,
which takes effect immediately and overrides `.env`.

### 4c. Model

Fish Audio selects its speech model through a request header. BYTESTEIN sends `FISH_TTS_MODEL`, which defaults to
`s1`. If Fish Audio's API reference lists a newer model you prefer, put its name there.

**Free trial:** a free account has no credit for `s1`; Fish Audio answers "402 Insufficient API credit" and
suggests its free model. Set `FISH_TTS_MODEL=s2.1-pro-free` (tested working with a free-trial key). Once you buy
credit, you can switch back to `s1` or another paid model.

### What BYTESTEIN sends

```
POST https://api.fish.audio/v1/tts
Authorization: Bearer <FISH_API_KEY>
model: <FISH_TTS_MODEL>
{"text": "...", "reference_id": "<voice id>", "format": "mp3", ...}
```

Replies are split into sentences, so speech starts after the first sentence. Saying something while BYTESTEIN
is talking interrupts it. If Fish Audio fails or isn't configured, the headset falls back to its built-in voice
and logs the reason; it never goes silent.

Reference: [Fish Audio text-to-speech API](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech).
Check that page for the current model names and options. It could not be opened from the environment this
project was built in, so the request above follows the published API format but has not been run against
Fish Audio yet. A unit test checks the exact request BYTESTEIN builds.

The alternative voice provider is `BYTESTEIN_TTS_PROVIDER=openai` with `OPENAI_API_KEY`.

---

## 5. Google (Gmail, Google Calendar, Tasks, Drive)

1. Go to <https://console.cloud.google.com>, create a project, and open **APIs & Services → Library**. Enable the
   **Gmail API**, **Google Calendar API**, **Google Tasks API** and **Google Drive API**.
2. Open **OAuth consent screen** and choose **External**. Fill in the app name and your email, then add yourself under
   **Test users**.
3. Open **Credentials → Create credentials → OAuth client ID → Web application**.
   * **Authorized redirect URI:** `https://<your BYTESTEIN_PUBLIC_URL>/oauth/google/callback`
4. Copy the ID and secret into `.env`:
   ```
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```
5. On the headset, go to **Settings → Accounts → Google → Connect** and approve.

Permissions requested: read mail, create drafts and send mail, calendar events, tasks, and files that BYTESTEIN
creates. Sending mail, sending a draft and deleting events or files **always ask you first**.

While the Google app is in *Testing* status, Google expires the sign-in after 7 days, and you reconnect in
Settings. Publishing the app for personal use removes that limit. Gmail permissions are classed as sensitive or
restricted by Google, so expect the "unverified app" screen for your own project.

## 6. Microsoft (Outlook, Microsoft calendar, To Do, OneDrive)

1. Go to <https://entra.microsoft.com> and open **App registrations → New registration**.
   * Supported accounts: *Accounts in any organizational directory and personal Microsoft accounts*.
   * Redirect URI: platform **Web**, `https://<your BYTESTEIN_PUBLIC_URL>/oauth/microsoft/callback`
2. Open **Certificates & secrets → New client secret** and copy the *Value*.
3. Open **API permissions → Microsoft Graph → Delegated** and add `offline_access`, `User.Read`, `Mail.ReadWrite`,
   `Mail.Send`, `Calendars.ReadWrite`, `Tasks.ReadWrite` and `Files.ReadWrite`.
4. In `.env`:
   ```
   MS_CLIENT_ID=<Application (client) ID>
   MS_CLIENT_SECRET=<secret value>
   MS_TENANT=common
   ```
5. On the headset, go to **Settings → Accounts → Microsoft → Connect**.

## 7. Canva

1. Go to <https://www.canva.com/developers> and create an **integration** under the Connect APIs.
2. Scopes: `profile:read`, `design:meta:read`, `design:content:read`, `design:content:write`, `asset:read` and
   `asset:write`.
3. Redirect URL: `https://<your BYTESTEIN_PUBLIC_URL>/oauth/canva/callback`
4. In `.env`, set `CANVA_CLIENT_ID` and `CANVA_CLIENT_SECRET`, then connect in Settings.

BYTESTEIN reports a Canva design only after Canva's API returns it, with its edit link.

## 8. Optional

* `BRAVE_API_KEY` (<https://brave.com/search/api/>): live results in the Browser window's search box. Without it,
  that box uses Claude's web search.
* Weather (Open-Meteo) and place names (OpenStreetMap Nominatim) need no key.

---

## 9. Install on Meta Quest 3 / 3S

### Try it in Quest Browser first

Open your `BYTESTEIN_PUBLIC_URL` in Quest Browser, enter the pairing key, then press **Enter Mixed Reality**.
Allow the microphone, the location and, if you want camera AI, the headset cameras.

**Live location:** the Quest has no GPS; it works out where you are from nearby Wi-Fi. Turn on
**Settings → Privacy & safety → Device permissions → Location services**, and allow **precise** location for
Quest Browser (or the BYTESTEIN app). Away from home, use a phone hotspot: BYTESTEIN needs internet to reach your
server anyway.

**The boundary:** a web app can't switch it off. When you walk past it, Quest pauses the view; BYTESTEIN keeps
listening and talking, and the dashboard reappears in front of you when the view returns. With
**Settings → Display → Dashboard in the headset: Follows me** (the default) the dashboard glides along as you walk. If you want no
boundary at all, Quest only allows that in developer mode (Meta Horizon phone app → Devices → Headset settings →
Developer mode, then on the headset: Settings → Developer → turn off the boundary). Only do that where you can see
your surroundings in passthrough, and never in a fully immersive (VR) mode.

### Install as a standalone app (APK)

Meta's packaging tool wraps the web app as a Quest app that appears in your library
([Meta: PWA packaging](https://developers.meta.com/horizon/documentation/web/pwa-packaging/)):

```bash
npm i -g @meta-quest/bubblewrap-cli
bubblewrap init --manifest https://<your BYTESTEIN_PUBLIC_URL>/manifest.webmanifest --metaquest
bubblewrap build                      # creates a signing key (keep it safe) and app-release-signed.apk
adb install app-release-signed.apk    # headset in developer mode, connected by USB
```

To put the headset in developer mode, use the Meta Horizon phone app: **Devices → Headset settings →
Developer mode**. A developer account is needed. You can also distribute the app through the Meta Horizon Store's
release channels with `ovr-platform-util`.

The server keeps running on your computer (or a small cloud machine). The app on the headset connects to it.

## 10. Check it works

```bash
pip install -r requirements-dev.txt
pytest -q          # 20 tests: AI tool loop, confirmations, security, Office files, voice requests
```

Then, on the headset:

BYTESTEIN starts **asleep**. While asleep it ignores everything except **"Good morning, Bytestein"**. While awake you
just talk to it, with no wake word, until you say **"Goodnight, Bytestein"**.

1. Say **"Good morning, Bytestein."** You should get a briefing of your connected calendar, mail, tasks and weather.
   Anything not connected is named as not connected, never described as empty.
2. Say **"Make me a presentation about our Q1 results."** A real PPTX appears in **Files → Presentations**.
3. Say **"Goodnight, Bytestein."** BYTESTEIN goes to sleep until the next "Good morning, Bytestein".
