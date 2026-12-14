"""Security that applies to every request: response headers, a request-size limit and the client's address.

Written as plain ASGI middleware so it wraps everything, including the single-page app and the game files.
"""

from __future__ import annotations

from starlette.requests import Request

# What the page itself may load. Google's sign-in script, button frame and styles are allowed; everything else is
# the app's own origin. Sandboxed games are separate documents that carry their own, stricter policy (see games.py).
CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://accounts.google.com/gsi/",
    "frame-src 'self' https://accounts.google.com/gsi/",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
])

STATIC_HEADERS = {
    b"x-content-type-options": b"nosniff",
    b"referrer-policy": b"strict-origin-when-cross-origin",
    b"permissions-policy": b"camera=(), microphone=(), geolocation=(), payment=(), usb=()",
}
DOC_PATHS = ("/docs", "/redoc", "/openapi.json")  # FastAPI's own pages (development only) load scripts from a CDN


class SecurityHeaders:
    def __init__(self, app, csp: str = CSP):
        self.app = app
        self.csp = csp.encode()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        https = scope.get("scheme") == "https" or any(
            k == b"x-forwarded-proto" and v.split(b",")[0].strip() == b"https" for k, v in scope["headers"]
        )
        is_doc = scope["path"].startswith(DOC_PATHS)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                have = {k.lower() for k, _ in headers}
                add = dict(STATIC_HEADERS)
                if not is_doc:
                    add[b"content-security-policy"] = self.csp  # a game file's own policy is kept: it is already in `have`
                if https:
                    add[b"strict-transport-security"] = b"max-age=31536000"
                headers += [(k, v) for k, v in add.items() if k not in have]
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


class BodyLimit:
    """Refuse request bodies over `limit` bytes, by the declared length or, for chunked uploads, as they arrive."""

    def __init__(self, app, limit: int):
        self.app, self.limit = app, limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        declared = next((v for k, v in scope["headers"] if k == b"content-length"), None)
        try:
            too_big = declared is not None and int(declared) > self.limit
        except ValueError:
            return await self._refuse(send, 400)
        if too_big:
            return await self._refuse(send, 413)
        seen = 0
        started = refused = False

        async def counting_receive():
            nonlocal seen, started, refused
            message = await receive()
            if message["type"] == "http.request" and not refused:
                seen += len(message.get("body", b""))
                if seen > self.limit:
                    # Answer now, then tell the app the client went away. (Raising here would be caught by the
                    # framework's own body reading and turned into a different error.)
                    refused = True
                    if not started:
                        started = True
                        await self._refuse(send, 413)
                    return {"type": "http.disconnect"}
            return message

        async def tracking_send(message):
            nonlocal started
            if refused:
                return
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, counting_receive, tracking_send)
        except Exception:
            if not refused:
                raise

    @staticmethod
    async def _refuse(send, status: int):
        body = b'{"detail":"request too large"}' if status == 413 else b'{"detail":"bad request"}'
        await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
        await send({"type": "http.response.body", "body": body})


def client_ip(request: Request, hops: int = 1) -> str:
    """The address the request really came from.

    `hops` is how many proxies sit in front of the app (Render's edge is one or more). Each proxy appends the address
    it received the connection from to X-Forwarded-For, so the entry `hops` from the right is the first one a client
    could not have written. Anything further left is client-controlled and ignored. With no header (or fewer entries
    than hops) the direct connection address is used.
    """
    chain = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    if hops >= 1 and len(chain) >= hops:
        return chain[-hops][:64]
    return (request.client.host if request.client else "unknown")[:64]
