"""Weather (Open-Meteo, no key), reverse geocoding (OpenStreetMap Nominatim), web reader and search."""
from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import urljoin, urlparse

import asyncio
import httpx

from .. import config
from .google import html_to_text

WMO = {
    0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Rime fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Heavy freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Rain showers", 81: "Rain showers", 82: "Violent rain showers", 85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Severe thunderstorm with hail",
}


_WX_CACHE: dict = {}  # (lat, lon rounded) -> (fetched at, result); weather changes slowly, so reuse it for 10 minutes


async def weather(lat: float, lon: float) -> dict:
    import time
    key = (round(lat, 2), round(lon, 2))
    hit = _WX_CACHE.get(key)
    if hit and time.monotonic() - hit[0] < 600:
        return hit[1]
    result = await _fetch_weather(lat, lon)
    _WX_CACHE[key] = (time.monotonic(), result)
    return result


async def _fetch_weather(lat: float, lon: float) -> dict:
    params = {
        "latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": 3,
        "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
    }
    async with httpx.AsyncClient(timeout=20) as c:
        for attempt in range(3):  # the free service sometimes answers 429 "too many requests" for a moment
            r = await c.get("https://api.open-meteo.com/v1/forecast", params=params)
            if r.status_code != 429 or attempt == 2:
                break
            await asyncio.sleep(1.5 * (attempt + 1))
    r.raise_for_status()
    j = r.json()
    cur, daily = j.get("current", {}), j.get("daily", {})
    days = []
    for i, d in enumerate(daily.get("time", [])):
        days.append({
            "date": d, "condition": WMO.get(daily["weather_code"][i], "Unknown"),
            "max": daily["temperature_2m_max"][i], "min": daily["temperature_2m_min"][i],
            "precipProbability": daily["precipitation_probability_max"][i],
            "sunrise": daily["sunrise"][i], "sunset": daily["sunset"][i],
        })
    return {
        "source": "Open-Meteo",
        "units": {"temperature": "°C", "wind": "km/h"},
        "current": {
            "temperature": cur.get("temperature_2m"), "feelsLike": cur.get("apparent_temperature"),
            "humidity": cur.get("relative_humidity_2m"), "wind": cur.get("wind_speed_10m"),
            "precipitation": cur.get("precipitation"), "condition": WMO.get(cur.get("weather_code"), "Unknown"),
        },
        "daily": days,
    }


async def geocode_name(name: str) -> dict | None:
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.get("https://geocoding-api.open-meteo.com/v1/search", params={"name": name, "count": 1})
    res = (r.json().get("results") or []) if r.status_code == 200 else []
    if not res:
        return None
    x = res[0]
    return {"lat": x["latitude"], "lon": x["longitude"], "label": f"{x['name']}, {x.get('country', '')}".strip(", ")}


_geo_cache: dict[tuple, str] = {}


async def reverse_geocode(lat: float, lon: float) -> str:
    key = (round(lat, 2), round(lon, 2))
    if key in _geo_cache:
        return _geo_cache[key]
    async with httpx.AsyncClient(timeout=15, headers={"User-Agent": config.HTTP_USER_AGENT}) as c:
        r = await c.get("https://nominatim.openstreetmap.org/reverse",
                        params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 10, "accept-language": "en"})
    r.raise_for_status()
    a = r.json().get("address", {})
    city = a.get("city") or a.get("town") or a.get("village") or a.get("county") or a.get("state") or ""
    label = ", ".join(x for x in (city, a.get("country", "")) if x)
    _geo_cache[key] = label
    return label


# ---------------- Safe web reader ----------------

def _is_public_host(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return False
    return True


async def read_page(url: str, max_chars: int = 40000) -> dict:
    if not re.match(r"^https?://", url):
        url = "https://" + url
    async with httpx.AsyncClient(timeout=20, follow_redirects=False, headers={"User-Agent": config.HTTP_USER_AGENT + " (reader)"}) as c:
        for _ in range(5):
            host = urlparse(url).hostname or ""
            if not _is_public_host(host):
                raise ValueError("That address is not a public website.")
            r = await c.get(url)
            if r.is_redirect:
                url = urljoin(url, r.headers.get("location", ""))
                continue
            break
    ctype = r.headers.get("content-type", "")
    html = r.text if "html" in ctype or "text" in ctype else ""
    title = ""
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    if m:
        title = html_to_text(m.group(1))
    links = []
    for href, text in re.findall(r'(?is)<a[^>]+href="([^"#][^"]*)"[^>]*>(.*?)</a>', html)[:400]:
        t = html_to_text(text)
        if t and len(t) < 120:
            links.append({"text": t, "url": urljoin(str(r.url), href)})
    body = re.sub(r"(?is)<(nav|header|footer|aside|form)[^>]*>.*?</\1>", " ", html)
    main = re.search(r"(?is)<(article|main)[^>]*>(.*?)</\1>", body)
    text = html_to_text(main.group(2) if main else body)
    return {"url": str(r.url), "status": r.status_code, "title": title, "text": text[:max_chars], "links": links[:80]}


async def brave_search(query: str, count: int = 10) -> list[dict]:
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.get("https://api.search.brave.com/res/v1/web/search", params={"q": query, "count": count},
                        headers={"X-Subscription-Token": config.BRAVE_API_KEY, "Accept": "application/json"})
    r.raise_for_status()
    return [{"title": x.get("title"), "url": x.get("url"), "snippet": html_to_text(x.get("description", ""))}
            for x in r.json().get("web", {}).get("results", [])]
