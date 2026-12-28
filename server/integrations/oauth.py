"""Generic OAuth 2.0 (authorization code + PKCE) used by Google, Microsoft and Canva."""
from __future__ import annotations

import base64
import hashlib
import secrets
import time
from dataclasses import dataclass, field
from urllib.parse import urlencode

import httpx

from .. import config, storage


class NotConnected(Exception):
    def __init__(self, provider: str):
        super().__init__(f"{provider} is not connected. Connect it in Settings > Integrations.")
        self.provider = provider


class NotConfigured(Exception):
    def __init__(self, provider: str, missing: str):
        super().__init__(f"{provider} is not configured on the server (set {missing} in .env).")


@dataclass
class Provider:
    name: str
    authorize_url: str
    token_url: str
    scopes: list[str]
    client_id: str
    client_secret: str = ""
    extra_auth_params: dict = field(default_factory=dict)
    basic_auth: bool = False  # Canva wants client credentials in a Basic header

    @property
    def configured(self) -> bool:
        return bool(self.client_id)


_pending: dict[str, dict] = {}  # state -> {provider, verifier, ts}


def _pkce() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def authorization_url(p: Provider) -> str:
    if not p.configured:
        raise NotConfigured(p.name, f"{p.name.upper()}_CLIENT_ID")
    # expire stale states
    now = time.time()
    for k in [k for k, v in _pending.items() if now - v["ts"] > 900]:
        _pending.pop(k, None)
    state = secrets.token_urlsafe(24)
    verifier, challenge = _pkce()
    _pending[state] = {"provider": p.name, "verifier": verifier, "ts": now}
    params = {
        "client_id": p.client_id,
        "response_type": "code",
        "redirect_uri": config.oauth_redirect(p.name),
        "scope": " ".join(p.scopes),
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        **p.extra_auth_params,
    }
    return f"{p.authorize_url}?{urlencode(params)}"


async def _token_request(p: Provider, data: dict) -> dict:
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    if p.basic_auth:
        cred = base64.b64encode(f"{p.client_id}:{p.client_secret}".encode()).decode()
        headers["Authorization"] = f"Basic {cred}"
    else:
        data["client_id"] = p.client_id
        if p.client_secret:
            data["client_secret"] = p.client_secret
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(p.token_url, data=data, headers=headers)
    if r.status_code >= 400:
        raise RuntimeError(f"{p.name} token exchange failed ({r.status_code}): {r.text[:300]}")
    tok = r.json()
    tok["obtained_at"] = time.time()
    return tok


async def complete(p: Provider, state: str, code: str) -> None:
    pend = _pending.pop(state, None)
    if not pend or pend["provider"] != p.name:
        raise RuntimeError("OAuth state mismatch or expired. Start the connection again from Settings.")
    tok = await _token_request(
        p,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": config.oauth_redirect(p.name),
            "code_verifier": pend["verifier"],
        },
    )
    storage.tokens.update(lambda d: d.__setitem__(p.name, tok))


def disconnect(name: str) -> None:
    storage.tokens.update(lambda d: d.pop(name, None))


def is_connected(name: str) -> bool:
    return name in storage.tokens.load()


async def access_token(p: Provider) -> str:
    tok = storage.tokens.load().get(p.name)
    if not tok:
        raise NotConnected(p.name)
    expires = tok.get("obtained_at", 0) + int(tok.get("expires_in", 3600)) - 120
    if time.time() < expires:
        return tok["access_token"]
    if not tok.get("refresh_token"):
        raise NotConnected(p.name)
    new = await _token_request(p, {"grant_type": "refresh_token", "refresh_token": tok["refresh_token"]})
    if "refresh_token" not in new:
        new["refresh_token"] = tok["refresh_token"]
    storage.tokens.update(lambda d: d.__setitem__(p.name, new))
    return new["access_token"]


async def api(p: Provider, method: str, url: str, **kw) -> httpx.Response:
    token = await access_token(p)
    headers = kw.pop("headers", {}) or {}
    headers["Authorization"] = f"Bearer {token}"
    async with httpx.AsyncClient(timeout=60) as c:
        r = await c.request(method, url, headers=headers, **kw)
    if r.status_code == 401:
        raise NotConnected(p.name)
    if r.status_code >= 400:
        raise RuntimeError(f"{p.name} API error {r.status_code}: {r.text[:400]}")
    return r


GOOGLE = Provider(
    name="google",
    authorize_url="https://accounts.google.com/o/oauth2/v2/auth",
    token_url="https://oauth2.googleapis.com/token",
    scopes=[
        "openid",
        "email",
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.compose",
        "https://www.googleapis.com/auth/calendar.events",
        "https://www.googleapis.com/auth/tasks",
        "https://www.googleapis.com/auth/drive.file",
    ],
    client_id=config.GOOGLE_CLIENT_ID,
    client_secret=config.GOOGLE_CLIENT_SECRET,
    extra_auth_params={"access_type": "offline", "prompt": "consent", "include_granted_scopes": "true"},
)

MICROSOFT = Provider(
    name="microsoft",
    authorize_url=f"https://login.microsoftonline.com/{config.MS_TENANT}/oauth2/v2.0/authorize",
    token_url=f"https://login.microsoftonline.com/{config.MS_TENANT}/oauth2/v2.0/token",
    scopes=[
        "offline_access",
        "User.Read",
        "Mail.ReadWrite",
        "Mail.Send",
        "Calendars.ReadWrite",
        "Tasks.ReadWrite",
        "Files.ReadWrite",
    ],
    client_id=config.MS_CLIENT_ID,
    client_secret=config.MS_CLIENT_SECRET,
)

CANVA = Provider(
    name="canva",
    authorize_url="https://www.canva.com/api/oauth/authorize",
    token_url="https://api.canva.com/rest/v1/oauth/token",
    scopes=[
        "profile:read",
        "design:meta:read",
        "design:content:read",
        "design:content:write",
        "asset:read",
        "asset:write",
    ],
    client_id=config.CANVA_CLIENT_ID,
    client_secret=config.CANVA_CLIENT_SECRET,
    basic_auth=True,
)

PROVIDERS = {p.name: p for p in (GOOGLE, MICROSOFT, CANVA)}
