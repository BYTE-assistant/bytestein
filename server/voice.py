"""Speech-to-text and text-to-speech providers. Swappable through .env or the Settings panel."""
from __future__ import annotations

import re

import httpx

from . import config, storage


class VoiceError(Exception):
    pass


# ---------------------------------------------------------------- STT

async def transcribe(audio: bytes, filename: str = "speech.wav", language: str = "") -> str:
    provider = config.STT_PROVIDER
    if provider == "groq":
        if not config.GROQ_API_KEY:
            raise VoiceError("Speech recognition needs GROQ_API_KEY in .env.")
        return await _openai_style("https://api.groq.com/openai/v1/audio/transcriptions", config.GROQ_API_KEY,
                                   config.GROQ_STT_MODEL, audio, filename, language)
    if provider == "openai":
        if not config.OPENAI_API_KEY:
            raise VoiceError("Speech recognition needs OPENAI_API_KEY in .env.")
        return await _openai_style("https://api.openai.com/v1/audio/transcriptions", config.OPENAI_API_KEY,
                                   config.OPENAI_STT_MODEL, audio, filename, language)
    if provider == "fish":
        if not config.FISH_API_KEY:
            raise VoiceError("Speech recognition needs FISH_API_KEY in .env.")
        data = {"ignore_timestamps": "true"}
        if language:
            data["language"] = language
        async with httpx.AsyncClient(timeout=60) as c:
            r = await c.post("https://api.fish.audio/v1/asr", headers={"Authorization": f"Bearer {config.FISH_API_KEY}"},
                             files={"audio": (filename, audio, "audio/wav")}, data=data)
        if r.status_code >= 400:
            raise VoiceError(f"Fish Audio ASR error {r.status_code}: {r.text[:200]}")
        return (r.json().get("text") or "").strip()
    raise VoiceError(f"Unknown STT provider '{provider}'.")


async def _openai_style(url: str, key: str, model: str, audio: bytes, filename: str, language: str) -> str:
    data = {"model": model, "response_format": "json", "temperature": "0",
            "prompt": "Good morning, Bytestein. Goodnight, Bytestein."}  # spells the assistant's name right
    if language:
        data["language"] = language
    async with httpx.AsyncClient(timeout=60) as c:
        r = await c.post(url, headers={"Authorization": f"Bearer {key}"}, files={"file": (filename, audio, "audio/wav")}, data=data)
    if r.status_code >= 400:
        raise VoiceError(f"Transcription error {r.status_code}: {r.text[:200]}")
    return (r.json().get("text") or "").strip()


# Whisper-family models hallucinate these on silence / noise.
_HALLUCINATIONS = re.compile(
    r"^(thank you\.?|thanks for watching!?|you|\.|bye\.?|subtitles by.*|amara\.org.*|\[.*\]|\(.*\))$", re.I)


def is_noise(text: str) -> bool:
    t = text.strip()
    return not t or bool(_HALLUCINATIONS.match(t)) or len(re.sub(r"\W", "", t)) < 2


# ---------------------------------------------------------------- TTS

def tts_settings() -> dict:
    s = storage.settings.load()
    provider = s.get("tts_provider") or config.TTS_PROVIDER
    voice = s.get("tts_voice_id") or (config.FISH_VOICE_ID if provider == "fish" else config.OPENAI_TTS_VOICE)
    return {"provider": provider, "voice": voice}


def speakable(text: str) -> str:
    """Strip markdown and links so the voice doesn't read symbols aloud."""
    t = re.sub(r"```.*?```", " ", text, flags=re.S)
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    t = re.sub(r"https?://\S+", "the link", t)
    t = re.sub(r"[*_#>`|]+", "", t)
    t = re.sub(r"^\s*[-•]\s+", "", t, flags=re.M)
    return re.sub(r"\s+", " ", t).strip()


async def open_stream(text: str):
    """Starts Fish Audio speech and returns (async byte iterator, mime) as soon as Fish answers, so playback can
    begin with the first audio (about 0.5 s) instead of after the whole sentence (about 2 s).
    Returns None when the provider can't stream (the caller then uses synthesize()). Raises VoiceError on failure."""
    cfg = tts_settings()
    if cfg["provider"] != "fish":
        return None
    if not config.FISH_API_KEY:
        raise VoiceError("Fish Audio voice needs FISH_API_KEY in .env.")
    text = speakable(text)[:4000]
    if not text:
        raise VoiceError("Nothing to speak.")
    body = {"text": text, "format": "mp3", "mp3_bitrate": 128, "normalize": True, "latency": "balanced"}
    if cfg["voice"]:
        body["reference_id"] = cfg["voice"]
    client = httpx.AsyncClient(timeout=httpx.Timeout(90, connect=10))
    req = client.build_request("POST", "https://api.fish.audio/v1/tts", json=body,
                               headers={"Authorization": f"Bearer {config.FISH_API_KEY}", "model": config.FISH_TTS_MODEL})
    r = await client.send(req, stream=True)
    if r.status_code >= 400:
        detail = (await r.aread())[:200].decode(errors="replace")
        await r.aclose(); await client.aclose()
        raise VoiceError(f"Fish Audio TTS error {r.status_code}: {detail}")

    async def chunks():
        try:
            async for c in r.aiter_bytes():
                yield c
        finally:
            await r.aclose(); await client.aclose()
    return chunks(), "audio/mpeg"


async def synthesize(text: str) -> tuple[bytes, str]:
    """Returns (audio bytes, mime). Raises VoiceError when the provider is 'browser' or misconfigured."""
    cfg = tts_settings()
    text = speakable(text)[:4000]
    if not text:
        raise VoiceError("Nothing to speak.")
    if cfg["provider"] == "fish":
        if not config.FISH_API_KEY:
            raise VoiceError("Fish Audio voice needs FISH_API_KEY in .env.")
        body = {"text": text, "format": "mp3", "mp3_bitrate": 128, "normalize": True, "latency": "balanced"}
        if cfg["voice"]:
            body["reference_id"] = cfg["voice"]
        async with httpx.AsyncClient(timeout=90) as c:
            r = await c.post("https://api.fish.audio/v1/tts", json=body,
                             headers={"Authorization": f"Bearer {config.FISH_API_KEY}", "model": config.FISH_TTS_MODEL})
        if r.status_code >= 400:
            raise VoiceError(f"Fish Audio TTS error {r.status_code}: {r.text[:200]}")
        return r.content, "audio/mpeg"
    if cfg["provider"] == "openai":
        if not config.OPENAI_API_KEY:
            raise VoiceError("OpenAI voice needs OPENAI_API_KEY in .env.")
        body = {"model": config.OPENAI_TTS_MODEL, "voice": cfg["voice"] or "onyx", "input": text, "response_format": "mp3",
                "instructions": "Calm, confident, articulate British-leaning butler. Measured pace, warm but professional."}
        async with httpx.AsyncClient(timeout=90) as c:
            r = await c.post("https://api.openai.com/v1/audio/speech", json=body, headers={"Authorization": f"Bearer {config.OPENAI_API_KEY}"})
        if r.status_code >= 400:
            raise VoiceError(f"OpenAI TTS error {r.status_code}: {r.text[:200]}")
        return r.content, "audio/mpeg"
    raise VoiceError("browser")  # client falls back to the headset's built-in speech synthesis
