"""BYTESTEIN configuration. Every secret lives in the server environment (.env), never in the client."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


DATA_DIR = Path(env("BYTESTEIN_DATA_DIR", str(ROOT / "data"))).resolve()
FILES_DIR = DATA_DIR / "files"
PUBLIC_DIR = ROOT / "public"
DATA_DIR.mkdir(parents=True, exist_ok=True)
FILES_DIR.mkdir(parents=True, exist_ok=True)

# Public URL the headset uses to reach this server (needed for OAuth redirects).
PUBLIC_URL = env("BYTESTEIN_PUBLIC_URL", "http://localhost:8443").rstrip("/")
HOST = env("BYTESTEIN_HOST", "0.0.0.0")
PORT = int(env("BYTESTEIN_PORT", "8443"))
SSL_CERT = env("BYTESTEIN_SSL_CERT")
SSL_KEY = env("BYTESTEIN_SSL_KEY")

# Pairing key the headset must present. Without it nobody else on the network can use your assistant.
ACCESS_KEY = env("BYTESTEIN_ACCESS_KEY")

USER_TITLE = env("BYTESTEIN_USER_TITLE", "Mahdi Sir")
# Personality: "hero" (booming, fearless, All Might-style) or "butler" (calm, JARVIS-style)
PERSONA = env("BYTESTEIN_PERSONA", "hero").lower()
ASSISTANT_NAME = "BYTESTEIN"

# --- AI ---
ANTHROPIC_API_KEY = env("ANTHROPIC_API_KEY")
CLAUDE_MODEL = env("BYTESTEIN_CLAUDE_MODEL", "claude-opus-5-6")
CLAUDE_EFFORT = env("BYTESTEIN_CLAUDE_EFFORT", "medium")  # low | medium | high | xhigh | max
CLAUDE_FALLBACKS = env("BYTESTEIN_CLAUDE_FALLBACKS", "default")  # "default" or "off"

# Which AI is the brain: "groq" (open models on Groq, same key as speech recognition) or "claude".
# Unset: Claude when ANTHROPIC_API_KEY is set, otherwise Groq.
BRAIN = env("BYTESTEIN_BRAIN", "claude" if ANTHROPIC_API_KEY else ("groq" if env("GROQ_API_KEY") else "claude")).lower()
GROQ_CHAT_MODEL = env("GROQ_CHAT_MODEL", "openai/gpt-oss-120b")
GROQ_REASONING_EFFORT = env("GROQ_REASONING_EFFORT", "low")  # low (fastest replies) | medium | high
GROQ_VISION_MODEL = env("GROQ_VISION_MODEL", "qwen/qwen3.8-27b")  # sees camera photos ("what's in front of me?"); empty = off

# --- Voice (modular; nothing hardcoded to one vendor) ---
STT_PROVIDER = env("BYTESTEIN_STT_PROVIDER", "groq")  # groq | openai | fish
TTS_PROVIDER = env("BYTESTEIN_TTS_PROVIDER", "fish")  # fish | openai | browser
GROQ_API_KEY = env("GROQ_API_KEY")
GROQ_STT_MODEL = env("GROQ_STT_MODEL", "whisper-large-v3-turbo")
OPENAI_API_KEY = env("OPENAI_API_KEY")
OPENAI_STT_MODEL = env("OPENAI_STT_MODEL", "gpt-4o-mini-transcribe")
OPENAI_TTS_MODEL = env("OPENAI_TTS_MODEL", "gpt-4o-mini-tts")
OPENAI_TTS_VOICE = env("OPENAI_TTS_VOICE", "onyx")
FISH_API_KEY = env("FISH_API_KEY")
FISH_TTS_MODEL = env("FISH_TTS_MODEL", "s1")
FISH_VOICE_ID = env("FISH_VOICE_ID")  # the reference_id of the voice model on fish.audio

# --- Integrations (OAuth apps you register yourself) ---
GOOGLE_CLIENT_ID = env("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = env("GOOGLE_CLIENT_SECRET")
MS_CLIENT_ID = env("MS_CLIENT_ID")
MS_CLIENT_SECRET = env("MS_CLIENT_SECRET")
MS_TENANT = env("MS_TENANT", "common")
CANVA_CLIENT_ID = env("CANVA_CLIENT_ID")
CANVA_CLIENT_SECRET = env("CANVA_CLIENT_SECRET")
BRAVE_API_KEY = env("BRAVE_API_KEY")  # optional dedicated search for the Browser window

# Generic, non-identifying client name for public APIs (geocoding etc.)
HTTP_USER_AGENT = "BYTESTEIN-Assistant/1.0"


def oauth_redirect(provider: str) -> str:
    return f"{PUBLIC_URL}/oauth/{provider}/callback"


def capabilities() -> dict:
    """What is configured on this server. Booleans only; secrets never leave the server."""
    return {
        "brain": BRAIN,
        "ai": bool(GROQ_API_KEY) if BRAIN == "groq" else bool(ANTHROPIC_API_KEY),
        "model": GROQ_CHAT_MODEL if BRAIN == "groq" else CLAUDE_MODEL,
        "vision": BRAIN == "claude" or bool(GROQ_VISION_MODEL),
        "stt": {
            "provider": STT_PROVIDER,
            "ready": bool({"groq": GROQ_API_KEY, "openai": OPENAI_API_KEY, "fish": FISH_API_KEY}.get(STT_PROVIDER)),
        },
        "tts": {
            "provider": TTS_PROVIDER,
            "ready": TTS_PROVIDER == "browser"
            or bool({"openai": OPENAI_API_KEY, "fish": FISH_API_KEY}.get(TTS_PROVIDER)),
        },
        "google": bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET),
        "microsoft": bool(MS_CLIENT_ID),
        "canva": bool(CANVA_CLIENT_ID and CANVA_CLIENT_SECRET),
        "search": "brave" if BRAVE_API_KEY else ("groq" if BRAIN == "groq" and GROQ_API_KEY else ("claude" if ANTHROPIC_API_KEY else None)),
        "userTitle": USER_TITLE,
    }
