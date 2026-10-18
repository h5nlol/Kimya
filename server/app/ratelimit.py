"""Per-IP sliding-window rate limit (in memory; one process)."""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request


class RateLimiter:
    def __init__(self, limit: int, window_s: float, clock=time.monotonic):
        self.limit, self.window_s, self._clock = limit, window_s, clock
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, ip: str) -> float | None:
        """Record a hit. Returns None if allowed, else seconds until the oldest hit expires."""
        now = self._clock()
        with self._lock:
            q = self._hits[ip]
            while q and now - q[0] >= self.window_s:
                q.popleft()
            if len(q) >= self.limit:
                return max(1.0, self.window_s - (now - q[0]))
            q.append(now)
            return None

    def enforce(self, ip: str, what: str) -> None:
        wait = self.check(ip)
        if wait is not None:
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit reached for {what} ({self.limit} per {int(self.window_s)} s). Try again in {int(wait)} s.",
                headers={"Retry-After": str(int(wait))},
            )


def client_ip(request: Request, proxy_hops: int, ip_header: str = "") -> str:
    """The real client IP.

    1. `ip_header` (default X-Kimya-Client-Ip) is set by our own same-origin proxy (Vercel function) to the
       browser's address. The caller passes it only when X-Kimya-Key matched (app/auth.py); otherwise pass "".
    2. Otherwise, behind N proxies, the Nth entry from the right of X-Forwarded-For (entries further left
       can be forged by the client).
    """
    if ip_header:
        v = request.headers.get(ip_header)
        if v and v.strip():
            return v.split(",")[0].strip()[:64]
    if proxy_hops > 0:
        xff = request.headers.get("x-forwarded-for")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            if len(parts) >= proxy_hops:
                return parts[-proxy_hops]
            if parts:
                return parts[0]
    return request.client.host if request.client else "unknown"
