# BYTESTEIN

A mixed-reality AI assistant for **Meta Quest 3 and 3S**. It has a glass dashboard around a 3D particle sphere and
a voice assistant that addresses you as *Mahdi Sir*. It can read and summarize your email, run your calendar, make
real Word, PowerPoint and Excel files, design in Canva, research the web, and describe what's in front of you.

* **Setup and API keys:** [docs/SETUP.md](docs/SETUP.md) (Anthropic, Groq, Fish Audio voice, Google, Microsoft,
  Canva, and installing on Quest)
* **What's real and what the platform blocks:** [docs/CAPABILITIES.md](docs/CAPABILITIES.md)

## Quick start

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # add ANTHROPIC_API_KEY, GROQ_API_KEY, FISH_API_KEY ... (see docs/SETUP.md)
python -m server.main       # http://localhost:8443
```

## How it fits together

```
Quest 3 / 3S  ── WebXR app (public/) ──HTTPS──▶  BYTESTEIN server (server/) ──▶ Claude API
  passthrough, hands, mic, camera frame         keys, OAuth tokens (encrypted),   Groq / Fish Audio
  dashboard, sphere, voice loop                 Office files, memory, reminders   Gmail, Outlook, Canva ...
```

| Path | Contents |
|---|---|
| `public/js/main.js` | Scene, layout, input, XR session |
| `public/js/panels.js` | The dashboard panels, with positions taken from the reference image |
| `public/js/sphere.js` | GPU particle sphere |
| `public/js/voice.js`, `assistant.js` | Mic, voice activity detection, wake/sleep phrases, speech, interruption, Good Morning / Goodnight |
| `public/js/windows.js` | Apps, Browser, Files, Settings and other windows |
| `server/agent.py` | Claude conversation loop with tools, confirmations and citations |
| `server/tools.py` | Every action the assistant can take |
| `server/office.py` | DOCX / PPTX / XLSX / PDF generation |
| `server/integrations/` | Google, Microsoft, Canva, OAuth, weather, web reader |

## Safety rules built in

* API keys stay on the server, and the headset pairs with a key it sends only as a request header.
* OAuth (PKCE) for every account. Tokens are encrypted at rest, and each account has a Disconnect button.
* Sending mail, deleting events and deleting files need your spoken or tapped confirmation, and each confirmation
  can be used only once.
* The camera is used only for one still frame when you ask about your surroundings. Nothing is recorded, and the photo isn't kept.
* Say "open YouTube" (or Netflix, Spotify, WhatsApp, Gmail…) to open apps by voice.
* Missing integrations are reported as not connected and never replaced with sample data.

## Tests

```bash
pip install -r requirements-dev.txt
pytest -q
```

The suite runs the real Claude SDK tool loop against a scripted mock API. It covers file creation, confirmation
gates (including replay), honest handling of services that aren't connected, auth and proxy bypass attempts, path
traversal, SSRF, the exact Fish Audio request, and reopening the generated Office files.

## Status

Built and tested in desktop Chromium plus server tests. **It has not yet been run on Quest hardware**; see
[docs/CAPABILITIES.md](docs/CAPABILITIES.md).

Third-party assets: three.js (MIT), Inter and Michroma fonts (OFL), Lucide icons (ISC), world-atlas land outlines
(ISC), three-bvh-csg and three-mesh-bvh for solid modelling (MIT, `public/vendor/csg/`).

## Map and data credits

See `public/vendor/geo/CREDITS.txt`: Natural Earth (public domain), GeoNames (CC BY 4.0), NASA GIBS, Open-Meteo (CC BY 4.0), Windy Webcams.

## Shopping lists

Prices come from the Lebanese shops' own public catalogues (Robot Pi Shop, ElectroSlab), and each item is re-checked
on its live product page before it goes on a list. Parts no shop sells can get an estimate from Gemini, always
labelled as an estimate and kept out of the verified total.
