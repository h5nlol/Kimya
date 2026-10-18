"""Shared-secret check (SPEC B1): the Vercel proxy holds KIMYA_API_KEY and sends it as the X-Kimya-Key header."""
from __future__ import annotations

import hmac

from fastapi import Request

KEY_HEADER = "x-kimya-key"


def key_matches(request: Request, expected: str) -> bool:
    """True only if KIMYA_API_KEY is configured and the request carries it (constant-time compare)."""
    if not expected:
        return False
    given = request.headers.get(KEY_HEADER, "")
    return hmac.compare_digest(given.encode(), expected.encode())
