"""
ask_api.py — HTTP routes for the AI agent.

Drop-in: server.py calls `ask_api.handle(self, parsed)` alongside the
vault handler. Returns True when it has written a response.

Routes
------
GET  /api/ask/status
POST /api/ask/query        {question, k?}
POST /api/ask/flashcards   {path, count?}
POST /api/ask/guide        {paths[], title?}

The API key lives only in the server process environment. No route
returns it, and the browser never sees it.
"""

from __future__ import annotations

import json
from typing import Any

import ask


def _json(handler, code: int, payload: Any) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def _body(handler) -> dict:
    length = int(handler.headers.get("Content-Length", "0") or "0")
    if length <= 0:
        return {}
    try:
        return json.loads(handler.rfile.read(length).decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return {}


def handle(handler, parsed) -> bool:
    path = parsed.path
    if not path.startswith("/api/ask/"):
        return False

    if handler.command == "GET" and path == "/api/ask/status":
        _json(handler, 200, ask.status())
        return True

    if handler.command != "POST":
        _json(handler, 405, {"error": "Method not allowed"})
        return True

    body = _body(handler)

    if path == "/api/ask/query":
        question = str(body.get("question") or "").strip()
        if not question:
            _json(handler, 400, {"ok": False, "error": "question is required"})
            return True
        try:
            k = max(1, min(12, int(body.get("k") or 6)))
        except (TypeError, ValueError):
            k = 6
        history = body.get("history") if isinstance(body.get("history"), list) else []
        _json(handler, 200, ask.ask(question, k, history=history))
        return True

    if path == "/api/ask/flashcards":
        p = str(body.get("path") or "").strip()
        if not p:
            _json(handler, 400, {"ok": False, "error": "path is required"})
            return True
        try:
            count = max(3, min(12, int(body.get("count") or 6)))
        except (TypeError, ValueError):
            count = 6
        _json(handler, 200, ask.flashcards(p, count))
        return True

    if path == "/api/ask/guide":
        paths = body.get("paths") or []
        if not isinstance(paths, list) or not paths:
            _json(handler, 400, {"ok": False, "error": "paths[] is required"})
            return True
        _json(handler, 200, ask.study_guide(
            [str(p) for p in paths],
            str(body.get("title") or "Study guide"),
        ))
        return True

    _json(handler, 404, {"error": "Unknown ask route"})
    return True
