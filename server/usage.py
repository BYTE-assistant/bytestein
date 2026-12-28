"""AI usage for the dashboard: what the AI provider says is left of its limits, read from its own response headers.

Groq sends x-ratelimit-* headers with every answer (requests per day, tokens per minute), so nothing here is estimated.
"""
from __future__ import annotations

import datetime as dt
import re
import time

_last: dict = {}


def _seconds(v: str) -> float | None:
    """Groq reset times look like '10h19m12s', '7.66s' or '690ms'."""
    if not v:
        return None
    total, found = 0.0, False
    for num, unit in re.findall(r"([\d.]+)(ms|h|m|s)", v):
        found = True
        total += float(num) * {"h": 3600, "m": 60, "s": 1, "ms": 0.001}[unit]
    return total if found else None


def record(provider: str, model: str, headers) -> None:
    """Called after every AI response (including 429s, which carry the same headers)."""
    h = {k.lower(): v for k, v in headers.items()}
    if "x-ratelimit-limit-requests" not in h:
        return
    now = time.time()

    def num(k):
        try:
            return int(float(h[k]))
        except (KeyError, ValueError):
            return None

    rr, rt = _seconds(h.get("x-ratelimit-reset-requests", "")), _seconds(h.get("x-ratelimit-reset-tokens", ""))
    _last.update({
        "provider": provider, "model": model,
        "requestsLimit": num("x-ratelimit-limit-requests"), "requestsLeft": num("x-ratelimit-remaining-requests"),
        "tokensLimit": num("x-ratelimit-limit-tokens"), "tokensLeft": num("x-ratelimit-remaining-tokens"),
        "requestsResetAt": now + rr if rr is not None else None, "tokensResetAt": now + rt if rt is not None else None,
        "updated": now,
    })


def snapshot() -> dict:
    if not _last:
        return {"known": False}
    now = time.time()
    out = {k: v for k, v in _last.items() if not k.endswith("ResetAt")}
    out["known"] = True
    ra, ta = _last.get("requestsResetAt"), _last.get("tokensResetAt")
    # once a window has reset, the limit is full again
    if ra and now >= ra and out.get("requestsLimit") is not None:
        out["requestsLeft"] = out["requestsLimit"]
    if ta and now >= ta and out.get("tokensLimit") is not None:
        out["tokensLeft"] = out["tokensLimit"]
    out["requestsResetIn"] = max(0, round(ra - now)) if ra and now < ra else 0
    out["updated"] = dt.datetime.fromtimestamp(_last["updated"], dt.timezone.utc).isoformat()
    return out
