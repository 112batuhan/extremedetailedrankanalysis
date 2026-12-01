"""Rate-limited, disk-cached clients for the o!TR and osu! APIs.

Rate limits (with a comfortable margin):
  o!TR : key limit is 60 req / 60 s (fixed window, see otr repo
         apps/web/lib/auth/api-key-policy.ts). We use 1 request per 1.5 s (40/min).
  osu! : asked to stay below 1 req/s. We use 1 request per 1.5 s.
Every successful response is cached on disk, so re-runs cost no requests.
"""
import hashlib
import json
import os
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent
CACHE = Path(os.environ.get("CACHE_DIR") or ROOT / "data" / "cache")


def load_env():
    env = {}
    for name in (".env", ".env.txt"):
        p = ROOT / name
        if p.exists():
            for line in p.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    env[k.strip()] = v.strip().strip('"').strip("'")
    return env


ENV = load_env()
# real environment variables (e.g. on Railway) win over .env files
ENV.update({k: v for k, v in os.environ.items() if k in ("OTR_API_KEY", "OSU_CLIENT_ID", "OSU_CLIENT_SECRET") and v})
# Set OFFLINE=1 to read only from the cache (never call an API), e.g. while a fetch runs.
OFFLINE = os.environ.get("OFFLINE") == "1"


class Throttle:
    def __init__(self, min_interval):
        self.min_interval = min_interval
        self.last = 0.0

    def wait(self):
        d = time.monotonic() - self.last
        if d < self.min_interval:
            time.sleep(self.min_interval - d)
        self.last = time.monotonic()


def _cache_path(ns, url, params):
    key = url + "?" + json.dumps(params or {}, sort_keys=True)
    h = hashlib.sha1(key.encode()).hexdigest()
    return CACHE / ns / h[:2] / f"{h}.json"


class Client:
    ns = ""
    base = ""

    def __init__(self, interval):
        self.t = Throttle(interval)
        self.s = requests.Session()
        self.calls = 0

    def headers(self):
        return {}

    def get(self, path, params=None, use_cache=True):
        return self.request("GET", path, params, None, use_cache)

    def post(self, path, body, use_cache=True):
        return self.request("POST", path, None, body, use_cache)

    def request(self, method, path, params=None, body=None, use_cache=True):
        url = self.base + path
        cp = _cache_path(self.ns, url, params if body is None else {"__post": body})
        if use_cache and cp.exists():
            return json.loads(cp.read_text(encoding="utf-8"))
        if OFFLINE:
            return None
        for attempt in range(6):
            self.t.wait()
            self.calls += 1
            try:
                r = self.s.request(method, url, params=params, json=body, headers=self.headers(), timeout=60)
            except requests.RequestException as e:
                print(f"  [{self.ns}] network error {e}; retrying")
                time.sleep(10 * (attempt + 1))
                continue
            if r.status_code == 429:
                ra = float(r.headers.get("Retry-After", 60))
                print(f"  [{self.ns}] 429, sleeping {ra}s")
                time.sleep(ra + 2)
                continue
            if r.status_code == 401 and self.ns == "osu":
                self.token = None
                continue
            if r.status_code == 404:
                data = None
            elif r.status_code >= 500:
                time.sleep(10 * (attempt + 1))
                continue
            else:
                r.raise_for_status()
                data = r.json()
            cp.parent.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(data), encoding="utf-8")
            return data
        raise RuntimeError(f"failed: {url} {params}")


class OTR(Client):
    ns = "otr"
    base = "https://otr.stagec.net/api"

    def __init__(self):
        super().__init__(1.5)

    def headers(self):
        return {"Authorization": f"Bearer {ENV['OTR_API_KEY']}"}


class Osu(Client):
    ns = "osu"
    base = "https://osu.ppy.sh/api/v2"

    def __init__(self):
        super().__init__(1.5)
        self.token = None

    def headers(self):
        if not self.token:
            self.t.wait()
            r = requests.post(
                "https://osu.ppy.sh/oauth/token",
                data={
                    "client_id": ENV["OSU_CLIENT_ID"],
                    "client_secret": ENV["OSU_CLIENT_SECRET"],
                    "grant_type": "client_credentials",
                    "scope": "public",
                },
                timeout=60,
            )
            r.raise_for_status()
            self.token = r.json()["access_token"]
        return {"Authorization": f"Bearer {self.token}", "x-api-version": "20240529"}


# Profile badges that are not tournament placements (mapping, pooling, contributions). BWS counts
# tournament badges only, so these are left out of "bd" (fetch_badges.py, build.py).
NON_TOURNEY_BADGE = ("beatmapping", "pooling", "mappers' guild", "mapping", "nominat", "contribution",
                     "commitment", "spotlight", "contest", "featured artist")


def tourney_badges(descs):
    return [d for d in descs if not any(k in d.lower() for k in NON_TOURNEY_BADGE)]
