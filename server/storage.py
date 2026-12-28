"""Small JSON stores. OAuth tokens are encrypted at rest with a per-install key."""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet

from . import config

_lock = threading.RLock()


def _secret_key() -> bytes:
    env_key = config.env("BYTESTEIN_SECRET_KEY")
    if env_key:
        return env_key.encode()
    path = config.DATA_DIR / ".secret_key"
    if not path.exists():
        path.write_bytes(Fernet.generate_key())
        os.chmod(path, 0o600)
    return path.read_bytes().strip()


_fernet = Fernet(_secret_key())


class JsonStore:
    def __init__(self, name: str, encrypted: bool = False, default: Any = None):
        self.path: Path = config.DATA_DIR / (name + (".enc" if encrypted else ".json"))
        self.encrypted = encrypted
        self.default = default if default is not None else {}

    def load(self) -> Any:
        with _lock:
            if not self.path.exists():
                return json.loads(json.dumps(self.default))
            raw = self.path.read_bytes()
            if self.encrypted:
                raw = _fernet.decrypt(raw)
            return json.loads(raw)

    def save(self, data: Any) -> None:
        with _lock:
            raw = json.dumps(data, indent=None if self.encrypted else 2, default=str).encode()
            if self.encrypted:
                raw = _fernet.encrypt(raw)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_bytes(raw)
            os.chmod(tmp, 0o600)
            tmp.replace(self.path)

    def update(self, fn) -> Any:
        with _lock:
            data = self.load()
            result = fn(data)
            self.save(data)
            return result


tokens = JsonStore("tokens", encrypted=True)  # {provider: {...oauth token...}}
settings = JsonStore(
    "settings",
    default={
        "tts_voice_id": "",  # overrides FISH_VOICE_ID / OPENAI_TTS_VOICE when set
        "tts_provider": "",  # overrides BYTESTEIN_TTS_PROVIDER when set
        "location_label": "",
    },
)
memory = JsonStore("memory", default={"items": []})
reminders = JsonStore("reminders", default={"items": []})
