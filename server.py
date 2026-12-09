import http.server
import json
import mimetypes
import os
import re
import socketserver
import sys
import urllib.parse
from pathlib import Path

from scan_videos import DEFAULT_MEDIA_ROOT, write_generated_js

APP_ROOT = Path(__file__).resolve().parent
MEDIA_ROOT = Path(os.environ.get("MEDIA_ROOT", DEFAULT_MEDIA_ROOT)).resolve()
STATE_FILE = APP_ROOT / "study-data.json"
GENERATED_JS = APP_ROOT / "assets" / "js" / "videos.generated.js"

# Load .env into os.environ if present (no external dependencies)
_ENV_FILE = APP_ROOT / ".env"
if _ENV_FILE.is_file():
    for _line in _ENV_FILE.read_text(encoding="utf-8").splitlines():
        _line = _line.strip()
        if not _line or _line.startswith("#") or "=" not in _line:
            continue
        _k, _v = _line.split("=", 1)
        os.environ.setdefault(_k.strip(), _v.strip().strip('"').strip("'"))

# --- Meridian modules (drop-in) -------------------------------------------
_MODS = APP_ROOT / "modules"
for _m in ("vault", "ask"):
    _p = str(_MODS / _m)
    if _p not in sys.path:
        sys.path.insert(0, _p)
try:
    import vault_api
except Exception as _e:
    vault_api = None
    print(f"[vault] module not loaded: {_e}")
try:
    import ask_api
except Exception as _e:
    ask_api = None
    print(f"[ask] module not loaded: {_e}")
# --------------------------------------------------------------------------


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            pass
    return {"progress": {}, "tasks": {}, "dailyLog": {}}


def save_state(data: dict) -> None:
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(STATE_FILE)


class StudyHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if vault_api and vault_api.handle(self, parsed):
            return
        if ask_api and ask_api.handle(self, parsed):
            return
        if parsed.path == "/api/state":
            self._send_json(200, load_state())
            return
        if parsed.path == "/api/subtitle":
            qs_map = urllib.parse.parse_qs(parsed.query)
            rel = (qs_map.get("rel") or [""])[0].lstrip("/")
            srt_path = (APP_ROOT / "transcripts" / Path(rel).with_suffix(".srt")).resolve()
            t_root = (APP_ROOT / "transcripts").resolve()
            try:
                srt_path.relative_to(t_root)
            except ValueError:
                self.send_error(403, "Forbidden")
                return
            if not srt_path.is_file():
                self.send_error(404, "No subtitle")
                return
            srt_txt = srt_path.read_text(encoding="utf-8", errors="replace")
            vtt_txt = "WEBVTT\n\n" + re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", srt_txt)
            body = vtt_txt.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/vtt; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path.startswith("/media/"):
            self._serve_media(parsed.path[len("/media/"):])
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if vault_api and vault_api.handle(self, parsed):
            return
        if ask_api and ask_api.handle(self, parsed):
            return
        if parsed.path == "/api/state":
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                incoming = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON"})
                return
            state = load_state()
            for k in ("progress", "tasks", "dailyLog", "focusLog", "focusSessions", "revision", "notes", "settings", "clips"):
                if k in incoming and isinstance(incoming[k], (dict, list)):
                    state[k] = incoming[k]
            save_state(state)
            self._send_json(200, {"ok": True})
            return

        if parsed.path == "/api/rescan":
            count, total_sec = write_generated_js(GENERATED_JS, str(MEDIA_ROOT))
            self._send_json(200, {"ok": True, "count": count, "hours": round(total_sec / 3600, 2)})
            return

        if parsed.path == "/api/backup":
            import datetime
            bdir = APP_ROOT / "backups"
            bdir.mkdir(exist_ok=True)
            stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S")
            bfile = bdir / f"study-data-{stamp}.json"
            bfile.write_text(json.dumps(load_state(), ensure_ascii=False, indent=2), encoding="utf-8")
            self._send_json(200, {"ok": True, "file": f"backups/{bfile.name}"})
            return

        if parsed.path == "/api/transcribe":
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                body = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON"})
                return
            rel = str(body.get("relPath") or "").lstrip("/")
            try:
                vid_path = (MEDIA_ROOT / rel).resolve()
                vid_path.relative_to(MEDIA_ROOT)
            except ValueError:
                self._send_json(403, {"error": "Forbidden"})
                return
            if not vid_path.is_file():
                self._send_json(404, {"error": "Video file not found"})
                return
            srt_out = APP_ROOT / "transcripts" / Path(rel).with_suffix(".srt")
            if srt_out.is_file():
                self._send_json(200, {"ok": True, "cached": True})
                return
            try:
                from faster_whisper import WhisperModel
                import generate_subtitles as gs
                if not hasattr(StudyHandler, "_whisper_model"):
                    StudyHandler._whisper_model = WhisperModel("tiny.en", device="cpu", compute_type="int8")
                segments, _ = StudyHandler._whisper_model.transcribe(str(vid_path), beam_size=1, vad_filter=True)
                lines = []
                cues = 0
                for idx, seg in enumerate(segments, 1):
                    text = seg.text.strip()
                    if not text:
                        continue
                    lines.append(f"{idx}\n{gs.fmt_srt_ts(seg.start)} --> {gs.fmt_srt_ts(seg.end)}\n{text}\n")
                    cues += 1
                srt_out.parent.mkdir(parents=True, exist_ok=True)
                srt_out.write_text("\n".join(lines), encoding="utf-8")
                if vault_api and ask_api:
                    import vault, ingest, ask
                    parsed_cues = ingest.parse_srt(srt_out.read_text(encoding="utf-8", errors="replace"))
                    body_lines = "\n".join(f"@{ingest.hms(s)} {t}" for s, t in parsed_cues)
                    for item in vault.list_notes("lessons"):
                        n = vault.read_note(item["path"])
                        if n and n.get("lesson") == rel:
                            new_body = re.sub(r"\n## Transcript\b.*?(?=\n## |\Z)", f"\n## Transcript\n\n{body_lines}\n", n["body"], flags=re.S)
                            if new_body == n["body"]:
                                new_body = n["body"].rstrip() + f"\n\n## Transcript\n\n{body_lines}\n"
                            vault.write_note(rel=item["path"], title=n["title"], body=new_body, tags=n.get("tags", []), lesson=n.get("lesson", ""), kind="lessons")
                            break
                    ask.build_index(force=True)
                self._send_json(200, {"ok": True, "cached": False, "cues": cues})
            except Exception as e:
                self._send_json(500, {"ok": False, "error": str(e)})
            return

        if parsed.path == "/api/focus-guard":
            import subprocess
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                body = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON"})
                return
            apps = body.get("apps") or []
            protected = {
                "explorer.exe", "svchost.exe", "csrss.exe", "wininit.exe", "lsass.exe",
                "python.exe", "pythonw.exe", "cmd.exe", "powershell.exe", "pwsh.exe",
                "code.exe", "conhost.exe",
            }
            closed = []
            for name in apps:
                exe = str(name).strip().lower()
                if not exe or not exe.endswith(".exe") or not re.match(r"^[a-z0-9_.-]+$", exe):
                    continue
                if exe in protected:
                    continue
                res = subprocess.run(
                    ["taskkill", "/IM", exe, "/F"],
                    capture_output=True, text=True, timeout=3
                )
                if res.returncode == 0:
                    closed.append(exe)
            self._send_json(200, {"ok": True, "closed": closed})
            return

        self._send_json(404, {"error": "Not found"})

    def _serve_media(self, raw_rel: str):
        rel = urllib.parse.unquote(raw_rel).lstrip("/")
        try:
            target = (MEDIA_ROOT / rel).resolve()
            target.relative_to(MEDIA_ROOT)
        except ValueError:
            self.send_error(403, "Forbidden")
            return

        if not target.is_file():
            self.send_error(404, "Media file not found")
            return

        size = target.stat().st_size
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        range_hdr = self.headers.get("Range")

        start = 0
        end = size - 1
        status = 200

        if range_hdr:
            m = re.match(r"bytes=(\d*)-(\d*)", range_hdr)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                    return
                status = 206

        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()

        chunk = 256 * 1024
        with open(target, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                buf = f.read(min(chunk, remaining))
                if not buf:
                    break
                try:
                    self.wfile.write(buf)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    break
                remaining -= len(buf)

    def log_message(self, fmt, *args):
        # Keep console output concise
        pass


class ThreadingServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8099
    if not GENERATED_JS.exists():
        write_generated_js(GENERATED_JS, str(MEDIA_ROOT))
    server = ThreadingServer(("127.0.0.1", port), StudyHandler)
    print(f"Study Monitor running at http://127.0.0.1:{port} (media: {MEDIA_ROOT})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
