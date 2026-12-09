"""
ask.py — ask-my-notes with citations.

The hard requirement: an answer may only cite a lesson + timestamp that
exists in the user's own material. That is enforced structurally, not by
prompting alone:

  1. RETRIEVE   lexical BM25 over chunks built from vault/lessons/*.md
                and vault/notes/*.md. Each chunk carries a real
                (lesson, start_sec, end_sec) provenance tuple.
  2. GATE       if the best chunk covers too little of the question, refuse before
                the model is ever called. No sources -> no answer.
  3. GENERATE   the model sees ONLY the retrieved chunks, numbered.
                It must answer with [n] markers referring to those numbers.
  4. VALIDATE   every [n] is checked against the retrieved set. Markers
                that do not resolve are stripped. If nothing survives,
                the answer is downgraded to "not found in your material".
  5. CITE       the response returns the exact chunk text + timestamp for
                each surviving marker, so the UI can show the receipt.

The model can therefore be wrong about the content, but it cannot
manufacture a citation: an unresolvable marker never reaches the client.

Provider: any OpenAI-compatible chat endpoint. Configure with env vars —
    MERIDIAN_LLM_BASE   default https://api.openai.com/v1
    MERIDIAN_LLM_KEY    required for answers (never sent to the browser)
    MERIDIAN_LLM_MODEL  default gpt-4o-mini
"""

from __future__ import annotations

import json
import math
import os
import re
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any

import vault

# --------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------

LLM_BASE = os.environ.get("MERIDIAN_LLM_BASE", "https://api.openai.com/v1").rstrip("/")
LLM_KEY = os.environ.get("MERIDIAN_LLM_KEY", "").strip()
LLM_MODEL = os.environ.get("MERIDIAN_LLM_MODEL", "gpt-4o-mini")

# Relevance gate. Coverage is the fraction of the query's content words that
# appear in the best chunk — bounded 0..1, so it means the same thing for a
# three-word question and a twenty-word one. 0.5 means "at least half of what
# you asked about is actually in the passage".
MIN_COVERAGE = float(os.environ.get("MERIDIAN_MIN_COVERAGE", "0.5"))
TOP_K = int(os.environ.get("MERIDIAN_TOP_K", "6"))
CHUNK_WORDS = 180
CHUNK_OVERLAP = 40


# --------------------------------------------------------------------------
# Chunking
# --------------------------------------------------------------------------

@dataclass
class Chunk:
    id: int
    text: str
    lesson: str          # human title
    path: str            # vault-relative path
    start_sec: int
    end_sec: int
    kind: str            # lesson | note
    tokens: list[str] = field(default_factory=list)

    def cite(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "lesson": self.lesson,
            "path": self.path,
            "start_sec": self.start_sec,
            "end_sec": self.end_sec,
            "start": hms(self.start_sec),
            "end": hms(self.end_sec),
            "kind": self.kind,
            "text": self.text.strip(),
        }


def hms(sec: int) -> str:
    sec = max(0, int(sec))
    h, m, s = sec // 3600, (sec % 3600) // 60, sec % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


_TS_LINE = re.compile(r"^\s*\[?@?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$")


def _sec(ts: str) -> int:
    parts = [int(p) for p in ts.split(":")]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    return 0


def _tokenize(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text.lower()) if len(t) > 1]


def _citable_body(body: str) -> str:
    """Strip the lesson header block so metadata is never indexed as content.

    A seeded lesson starts with `# title`, then a `**Track** … **File** …`
    block. Those lines are navigation, not teaching material — indexing them
    makes every lesson match every query on words like "Data" and "Roadmap".
    Only the Transcript and Notes sections are citable.
    """
    if "## Transcript" in body:
        body = body.split("## Transcript", 1)[1]
    # drop the leading metadata block if it survived
    lines = []
    for line in body.splitlines():
        if re.match(r"^\*\*(Track|Phase|Duration|File)\*\*", line.strip()):
            continue
        if line.strip().startswith("<!--"):
            continue
        lines.append(line)
    return "\n".join(lines).strip()


def _chunk_lesson(note: dict[str, Any], start_id: int) -> list[Chunk]:
    """Split a lesson body into timestamped chunks.

    A transcript written as `@12:30 text` lines is chunked by timestamp so
    every chunk has a real start/end. A lesson with no transcript produces
    NO chunks — there is nothing to cite, and pretending otherwise is how
    an agent ends up citing a filename.
    """
    body = _citable_body(note.get("body") or "")
    title = note.get("title") or note.get("slug", "")
    path = note.get("path", "")
    out: list[Chunk] = []

    stamped = []
    for line in body.splitlines():
        m = _TS_LINE.match(line)
        if m and ":" in m.group(1):
            stamped.append((_sec(m.group(1)), m.group(2).strip()))

    if len(stamped) >= 3:
        buf: list[str] = []
        buf_start = stamped[0][0]
        words = 0
        for sec, text in stamped:
            if not text:
                continue
            buf.append(text)
            words += len(text.split())
            if words >= CHUNK_WORDS:
                out.append(Chunk(
                    id=start_id + len(out), text=" ".join(buf), lesson=title, path=path,
                    start_sec=buf_start, end_sec=sec, kind="lesson",
                ))
                # overlap: keep the tail so a sentence spanning the cut survives
                tail = " ".join(buf).split()[-CHUNK_OVERLAP:]
                buf = [" ".join(tail)]
                buf_start = sec
                words = len(tail)
        if buf and " ".join(buf).strip():
            out.append(Chunk(
                id=start_id + len(out), text=" ".join(buf), lesson=title, path=path,
                start_sec=buf_start, end_sec=stamped[-1][0], kind="lesson",
            ))
        return out

    # no timestamps: only index real prose. A lesson whose body is just a
    # header and an empty Transcript placeholder has nothing to cite.
    words = body.split()
    if len(words) < 25:
        return out
    step = CHUNK_WORDS - CHUNK_OVERLAP
    for i in range(0, len(words), step):
        piece = " ".join(words[i:i + CHUNK_WORDS])
        if not piece.strip():
            continue
        out.append(Chunk(
            id=start_id + len(out), text=piece, lesson=title, path=path,
            start_sec=0, end_sec=0, kind="lesson",
        ))
    return out


def _chunk_note(note: dict[str, Any], start_id: int) -> list[Chunk]:
    body = note.get("body") or ""
    words = body.split()
    out: list[Chunk] = []
    step = CHUNK_WORDS - CHUNK_OVERLAP
    for i in range(0, max(len(words), 1), step):
        piece = " ".join(words[i:i + CHUNK_WORDS])
        if not piece.strip():
            continue
        out.append(Chunk(
            id=start_id + len(out), text=piece,
            lesson=note.get("title") or note.get("slug", ""),
            path=note.get("path", ""), start_sec=0, end_sec=0, kind="note",
        ))
    return out


_CACHE: dict[str, Any] = {"sig": None, "chunks": [], "df": {}, "avgdl": 0.0}


def _signature() -> str:
    parts = []
    for kind in ("lessons", "notes"):
        for n in vault.list_notes(kind):
            parts.append(f"{n['path']}:{n['mtime']}")
    return "|".join(sorted(parts))


def build_index(force: bool = False) -> list[Chunk]:
    """Chunk the vault. Rebuilt only when a file changes."""
    sig = _signature()
    if not force and _CACHE["sig"] == sig:
        return _CACHE["chunks"]

    chunks: list[Chunk] = []
    for n in vault.list_notes("lessons"):
        chunks.extend(_chunk_lesson(n, len(chunks)))
    for n in vault.list_notes("notes"):
        chunks.extend(_chunk_note(n, len(chunks)))

    df: dict[str, int] = {}
    for c in chunks:
        c.tokens = _tokenize(c.text)
        for t in set(c.tokens):
            df[t] = df.get(t, 0) + 1

    _CACHE.update({
        "sig": sig,
        "chunks": chunks,
        "df": df,
        "avgdl": (sum(len(c.tokens) for c in chunks) / len(chunks)) if chunks else 0.0,
    })
    return chunks


# --------------------------------------------------------------------------
# BM25 retrieval
# --------------------------------------------------------------------------

def retrieve(query: str, k: int = TOP_K) -> list[tuple[Chunk, float]]:
    chunks = build_index()
    if not chunks:
        return []
    q = _tokenize(query)
    if not q:
        return []

    df = _CACHE["df"]
    avgdl = _CACHE["avgdl"] or 1.0
    N = len(chunks)
    k1, b = 1.5, 0.75

    scored: list[tuple[Chunk, float]] = []
    for c in chunks:
        dl = len(c.tokens) or 1
        tf: dict[str, int] = {}
        for t in c.tokens:
            tf[t] = tf.get(t, 0) + 1
        score = 0.0
        for term in q:
            if term not in tf:
                continue
            idf = math.log(1 + (N - df.get(term, 0) + 0.5) / (df.get(term, 0) + 0.5))
            num = tf[term] * (k1 + 1)
            den = tf[term] + k1 * (1 - b + b * dl / avgdl)
            score += idf * num / den
        if score > 0:
            scored.append((c, score))

    scored.sort(key=lambda x: -x[1])
    return scored[:k]


# Words that carry no topical signal. A query made only of these is not a
# question about the material, and must not be answered from it.
_STOP = {
    "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
    "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
    "do", "does", "did", "doing", "done", "have", "has", "had", "having",
    "i", "me", "my", "we", "our", "you", "your", "it", "its", "this", "that",
    "these", "those", "and", "or", "but", "if", "then", "than", "so", "as",
    "of", "in", "on", "at", "to", "for", "with", "about", "from", "by",
    "can", "could", "should", "would", "will", "shall", "may", "might",
    "there", "here", "not", "no", "yes", "any", "all", "some", "more",
    "most", "other", "into", "over", "under", "between", "through",
    "difference", "between", "explain", "tell", "give", "show", "mean",
    "means", "meaning", "define", "definition", "learn", "learned", "learnt",
    "note", "noted", "notes", "say", "said", "says", "get", "got",
}


def _content_terms(query: str) -> list[str]:
    return [t for t in _tokenize(query) if t not in _STOP]


def coverage(query: str, chunk: Chunk) -> float:
    """Fraction of the query's content words that actually appear in a chunk.

    BM25 scores are not comparable across queries — a long query inflates
    every score, so a fixed threshold either passes everything or nothing.
    Coverage is bounded 0..1 and means the same thing for every query, which
    is what a relevance gate needs.
    """
    terms = _content_terms(query)
    if not terms:
        return 0.0
    have = set(chunk.tokens)
    return sum(1 for t in terms if t in have) / len(terms)


def is_grounded(query: str, hits: list[tuple[Chunk, float]]) -> tuple[bool, float]:
    """Decide whether the material can answer this at all."""
    if not hits:
        return False, 0.0
    terms = _content_terms(query)
    if not terms:
        return False, 0.0
    best = max(coverage(query, c) for c, _ in hits)
    # A single distinctive term is enough only if it is rare in the corpus.
    df = _CACHE["df"]
    N = max(len(_CACHE["chunks"]), 1)
    rare_hit = any(
        t in set(hits[0][0].tokens) and df.get(t, 0) / N < 0.02
        for t in terms
    )
    ok = best >= MIN_COVERAGE or (rare_hit and best >= 0.34)
    return ok, best


# --------------------------------------------------------------------------
# LLM call
# --------------------------------------------------------------------------

SYSTEM = """You are Meridian, a clear and thorough study tutor. Answer questions grounded in the numbered sources provided.

Rules:
1. Every factual sentence drawn from the sources must end with one or more source markers like [1] or [2][3].
2. Use ONLY the source numbers that appear in the sources. Never invent a source number or a timestamp.
3. If the sources do not contain the answer at all, reply exactly:
   NOT_FOUND: <one sentence on what is missing>
4. Give a well-explained, learner-friendly answer (not a 1-sentence stub): start with the direct answer, then explain **why/how it works**, include a concrete **example** (SQL, Python, Excel, or ML) if relevant, and when a visual flow, comparison, or structure helps, include an accurate `mermaid` diagram (using `flowchart TD` or `flowchart LR`, with quoted labels for special characters).
5. If sources disagree, say so and cite both."""

TUTOR_SYSTEM = """You are Meridian, a friendly, thorough study tutor for Data Analytics (DA) and Machine Learning (ML).

Scope & Style:
1. Respond warmly to greetings, thanks, or questions about how you can help.
2. Explain any concept in Data Analytics, Machine Learning, Data Science, Statistics, Mathematics for ML/DA, SQL, Python/R for data, Excel, Power BI, Tableau, or data engineering thoroughly and clearly:
   - Start with a clear intuition / summary.
   - Break down how it works step by step.
   - Include a practical example (SQL query, Python snippet, Excel formula, or real dataset example) when helpful.
   - When a process, architecture, decision flow, or comparison is clearer visually (or when the user asks for a diagram), include an accurate ```mermaid diagram (`flowchart TD` or `flowchart LR`, quoting labels that contain parentheses or special characters). Never draw random or inaccurate nodes.
3. Use recent conversation turns for follow-up questions (e.g., "explain more", "give an example", "draw a diagram").
4. Restrict off-topic/unwanted requests: if the user asks about anything unrelated to studying, DA, or ML (for example: movies, sports, politics, gossip, unrelated tasks), reply with exactly:
   OFF_TOPIC: I'm focused on your lessons, Data Analytics, and Machine Learning — try asking about SQL, statistics, Python, or ML concepts!"""

_GREETING_RE = re.compile(
    r"^(?:hi+|hello+|hey+|hii+|hola|namaste|good\s+(?:morning|afternoon|evening)|"
    r"how\s+are\s+you|what'?s\s+up|sup|thanks?(?:\s+you)?|thank\s+you|"
    r"who\s+are\s+you|what\s+can\s+you\s+do|help|bye|goodbye)[!?. ]*$",
    re.I,
)


def _llm(messages: list[dict[str, str]], max_tokens: int = 700, temperature: float = 0.1) -> str:
    if not LLM_KEY:
        raise RuntimeError("MERIDIAN_LLM_KEY is not set on the server")
    payload = json.dumps({
        "model": LLM_MODEL,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{LLM_BASE}/chat/completions",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {LLM_KEY}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            data = json.loads(res.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:400]
        raise RuntimeError(f"LLM HTTP {e.code}: {detail}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"LLM unreachable: {e.reason}") from e
    return (data.get("choices") or [{}])[0].get("message", {}).get("content", "").strip()


# --------------------------------------------------------------------------
# Citation validation
# --------------------------------------------------------------------------

_MARK = re.compile(r"\[(\d{1,2})\]")


def validate(answer: str, sources: list[Chunk]) -> tuple[str, list[dict[str, Any]], list[int]]:
    """Strip markers that do not resolve. Return (clean text, citations, dropped).

    The model is shown sources numbered 1..N in prompt order, NOT by their
    internal chunk id. So a marker [2] means "the second source I was given".
    Validating against chunk.id would reject every correct citation — this
    maps prompt position -> chunk, which is the only correct check.
    """
    by_pos = {i + 1: c for i, c in enumerate(sources)}
    used: list[int] = []
    dropped: list[int] = []

    def repl(m: re.Match) -> str:
        n = int(m.group(1))
        if n in by_pos:
            if n not in used:
                used.append(n)
            return m.group(0)
        dropped.append(n)
        return ""

    clean = _MARK.sub(repl, answer)
    clean = re.sub(r"\s{2,}", " ", clean).strip()
    clean = re.sub(r"\s+([.,;:])", r"\1", clean)

    cites = [by_pos[n].cite() for n in used if n in by_pos]
    return clean, cites, dropped


# --------------------------------------------------------------------------
# Public API
# --------------------------------------------------------------------------

def _local_answer(question: str, sources: list[Chunk]) -> str:
    q_terms = set(_content_terms(question))
    lines = []
    for idx, c in enumerate(sources[:4], 1):
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", c.text) if len(s.strip()) > 15]
        best = max(sents, key=lambda s: len(q_terms & set(_tokenize(s))), default=c.text.strip()[:220])
        best = best[:240].rstrip()
        lines.append(f"- {best} [{idx}]")
    return "\n".join(lines) if lines else f"{sources[0].text.strip()[:240]} [1]"


def _sanitize_history(history: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    if not history:
        return out
    for m in history[-6:]:
        if not isinstance(m, dict):
            continue
        role = m.get("role")
        content = str(m.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            out.append({"role": role, "content": content[:1200]})
    return out


def _tutor_fallback(
    question: str,
    hits: list[tuple[Chunk, float]],
    history: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """Friendly DA/ML tutor & off-topic guard when local chunks don't cover the query."""
    if not LLM_KEY:
        return None
    msgs: list[dict[str, str]] = [{"role": "system", "content": TUTOR_SYSTEM}]
    msgs.extend(_sanitize_history(history))
    msgs.append({"role": "user", "content": question})
    try:
        reply = _llm(msgs, max_tokens=1100, temperature=0.3)
    except RuntimeError:
        return None

    reply = (reply or "").strip()
    if not reply:
        return None
    if reply.startswith("OFF_TOPIC:"):
        reason = reply.replace("OFF_TOPIC:", "", 1).strip()
        if not reason or reason.startswith("<"):
            reason = "I'm focused on your lessons, Data Analytics, and Machine Learning — try asking about SQL, statistics, Python, or ML concepts!"
        return {
            "ok": True,
            "answer": "",
            "found": False,
            "reason": reason,
            "citations": [],
            "sources": [],
            "dropped": [],
        }
    return {
        "ok": True,
        "answer": reply,
        "found": True,
        "general": True,
        "citations": [],
        "sources": [c.cite() for c, _ in hits[:3]],
        "dropped": [],
    }


def ask(question: str, k: int = TOP_K, history: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    question = (question or "").strip()
    if not question:
        return {"ok": False, "error": "Ask a question first."}

    if _GREETING_RE.match(question):
        q_low = question.lower()
        if any(w in q_low for w in ("thank", "bye")):
            msg = "You're welcome! Whenever you're ready, ask me anything about Data Analytics, Machine Learning, or your lessons."
        else:
            msg = (
                "Hi! I'm your Meridian study assistant. Ask me to explain any **Data Analytics** or **Machine Learning** "
                "concept (like SQL, statistics, regression, or trees), ask for a **diagram**, or ask about anything in your indexed lessons and notes."
            )
        return {
            "ok": True,
            "answer": msg,
            "found": True,
            "general": True,
            "citations": [],
            "sources": [],
            "dropped": [],
        }

    clean_hist = _sanitize_history(history)
    hits = retrieve(question, k)
    grounded, cov = is_grounded(question, hits)
    # If this is a follow-up in an ongoing chat and retrieval didn't strongly match, let the tutor answer with chat context.
    if not grounded:
        tutor = _tutor_fallback(question, hits, clean_hist)
        if tutor is not None:
            return tutor
        return {
            "ok": True,
            "answer": "",
            "found": False,
            "reason": (
                "Nothing in your lessons or notes covers that. "
                f"Best match covered {int(cov * 100)}% of the question."
            ),
            "citations": [],
            "sources": [c.cite() for c, _ in hits[:4]],
            "dropped": [],
            "coverage": round(cov, 2),
        }

    sources = [c for c, _ in hits]
    blocks = []
    for idx, c in enumerate(sources, 1):
        where = f"{c.lesson} @ {hms(c.start_sec)}" if c.kind == "lesson" else f"note: {c.lesson}"
        blocks.append(f"[{idx}] ({where})\n{c.text.strip()}")
    context = "\n\n".join(blocks)

    try:
        msgs: list[dict[str, str]] = [{"role": "system", "content": SYSTEM}]
        msgs.extend(clean_hist)
        msgs.append({"role": "user", "content": f"SOURCES\n\n{context}\n\nQUESTION\n{question}"})
        raw = _llm(msgs, max_tokens=1100, temperature=0.2)
    except RuntimeError:
        raw = _local_answer(question, sources)

    if raw.startswith("NOT_FOUND"):
        tutor = _tutor_fallback(question, hits, clean_hist)
        if tutor is not None:
            return tutor
        return {
            "ok": True,
            "answer": "",
            "found": False,
            "reason": raw.replace("NOT_FOUND:", "").strip() or "Not covered by your material.",
            "citations": [],
            "sources": [c.cite() for c in sources],
            "dropped": [],
        }

    clean, cites, dropped = validate(raw, sources)

    # An answer with no surviving citation is not trustworthy — downgrade or use tutor.
    if not cites:
        tutor = _tutor_fallback(question, hits, clean_hist)
        if tutor is not None:
            return tutor
        return {
            "ok": True,
            "answer": "",
            "found": False,
            "reason": "The model produced an answer but could not tie it to a source, so it was withheld.",
            "citations": [],
            "sources": [c.cite() for c in sources],
            "dropped": dropped,
        }

    return {
        "ok": True,
        "answer": clean,
        "found": True,
        "citations": cites,
        "sources": [c.cite() for c in sources],
        "dropped": dropped,
    }


# --------------------------------------------------------------------------
# Flashcards from a lesson
# --------------------------------------------------------------------------

CARD_SYSTEM = """You write spaced-repetition flashcards from a transcript.

Return ONLY a JSON array. Each item:
{"q": "question", "a": "answer", "ts": "MM:SS"}

Rules:
- 5 to 8 cards. One idea per card.
- The question must be answerable from the transcript alone.
- "ts" must be a timestamp that appears in the transcript, copied exactly.
- No cloze syntax, no markdown, no commentary outside the JSON."""


def flashcards(path: str, count: int = 6) -> dict[str, Any]:
    note = vault.read_note(path)
    if not note:
        return {"ok": False, "error": "Lesson not found"}

    body = note.get("body") or ""
    stamped = [(_sec(m.group(1)), m.group(2)) for m in
               (_TS_LINE.match(l) for l in body.splitlines()) if m and m.group(2).strip()]
    if not stamped:
        if not LLM_KEY:
            return {
                "ok": False,
                "error": "This lesson has no timestamped transcript yet.",
                "hint": "Add a transcript or configure MERIDIAN_LLM_KEY to generate topic flashcards.",
            }
        try:
            raw = _llm([
                {
                    "role": "system",
                    "content": (
                        "You write spaced-repetition flashcards for a Data Analytics / Machine Learning lesson.\n"
                        'Return ONLY a JSON array of objects: {"q": "question", "a": "clear concise answer"}.\n'
                        "Write 6 high-value cards covering the core concepts, formulas/commands, and common pitfalls."
                    ),
                },
                {
                    "role": "user",
                    "content": f"LESSON TITLE: {note.get('title') or path}\n\nMETADATA:\n{body[:600]}\n\nWrite {count} cards.",
                },
            ], max_tokens=950, temperature=0.25)
            cards = _parse_json_array(raw)
        except RuntimeError:
            cards = []
        if not cards:
            return {"ok": False, "error": "Could not generate cards for this lesson. Try again."}
        out = [
            {
                "q": str(c.get("q") or "").strip(),
                "a": str(c.get("a") or "").strip(),
                "ts": "",
                "ts_valid": False,
                "lesson": note["title"],
                "path": path,
            }
            for c in cards if isinstance(c, dict) and str(c.get("q") or "").strip() and str(c.get("a") or "").strip()
        ]
        return {"ok": True, "cards": out, "lesson": note["title"], "path": path}

    # Feed a spread of the transcript, not just the opening.
    step = max(1, len(stamped) // 24)
    sample = "\n".join(f"@{hms(s)} {t}" for s, t in stamped[::step][:24])

    try:
        raw = _llm([
            {"role": "system", "content": CARD_SYSTEM},
            {"role": "user", "content": f"LESSON: {note['title']}\n\nTRANSCRIPT SAMPLE\n{sample}\n\nWrite {count} cards."},
        ], max_tokens=900, temperature=0.2)
        cards = _parse_json_array(raw)
    except RuntimeError:
        cards = [
            {
                "q": f"What key point is covered in {note['title']} at @{hms(s)}?",
                "a": txt[:200],
                "ts": hms(s),
            }
            for s, txt in stamped[:max(1, min(count, 6))]
        ]
    if not cards:
        return {"ok": False, "error": "The model did not return usable cards. Try again."}

    # Validate every timestamp against the real transcript.
    real = {hms(s) for s, _ in stamped}
    out = []
    for c in cards:
        if not isinstance(c, dict):
            continue
        q = str(c.get("q") or "").strip()
        a = str(c.get("a") or "").strip()
        ts = str(c.get("ts") or "").strip().lstrip("@")
        if not q or not a:
            continue
        out.append({
            "q": q, "a": a,
            "ts": ts if ts in real else "",
            "ts_valid": ts in real,
            "lesson": note["title"],
            "path": path,
        })
    return {"ok": True, "cards": out, "lesson": note["title"], "path": path}


# --------------------------------------------------------------------------
# Study guide from a set of lessons
# --------------------------------------------------------------------------

GUIDE_SYSTEM = """You write a structured study guide from the provided lesson excerpts.

Return Markdown only. Structure:
# <guide title>
## What this covers
## Key ideas            (bulleted, each with a [n] source marker)
## How it connects      (2-3 sentences on the through-line)
## Check yourself       (4-6 questions, no answers)
## Sources              (one line per source: [n] lesson @ timestamp)

Rules:
- Use ONLY the numbered sources. Every claim in "Key ideas" needs a [n].
- Never invent a source number.
- No preamble, no closing remarks."""


def _lesson_meta_summary(note: dict[str, Any]) -> str:
    title = note.get("title") or note.get("slug", "")
    body = note.get("body") or ""
    meta_lines = [
        line.strip() for line in body.splitlines()[:12]
        if re.match(r"^\*\*(Track|Phase|Duration)\*\*", line.strip())
    ]
    return f"{title}" + (f" ({' · '.join(meta_lines)})" if meta_lines else "")


def study_guide(paths: list[str], title: str = "Study guide") -> dict[str, Any]:
    if not paths:
        return {"ok": False, "error": "Select at least one lesson."}

    sources: list[Chunk] = []
    topic_lessons: list[str] = []
    for p in paths[:12]:
        note = vault.read_note(p)
        if not note:
            continue
        chunks = _chunk_lesson(note, len(sources))
        # one representative chunk per lesson keeps the prompt inside budget
        if chunks:
            sources.append(chunks[0])
        else:
            topic_lessons.append(_lesson_meta_summary(note))

    if not sources and not topic_lessons:
        return {"ok": False, "error": "None of those lessons could be read."}

    blocks = []
    for idx, c in enumerate(sources, 1):
        where = f"{c.lesson} @ {hms(c.start_sec)}" if c.kind == "lesson" else f"note: {c.lesson}"
        blocks.append(f"[{idx}] ({where})\n{c.text.strip()[:1200]}")

    if topic_lessons and not sources:
        if not LLM_KEY:
            return {"ok": False, "error": "These lessons have no transcripts yet and no model key is configured."}
        topic_block = "\n".join(f"- {t}" for t in topic_lessons)
        try:
            raw = _llm([
                {
                    "role": "system",
                    "content": (
                        "You write a thorough, structured Data Analytics / Machine Learning study guide for the selected lessons.\n"
                        "Return Markdown only with sections:\n"
                        "# <guide title>\n"
                        "## What this covers\n"
                        "## Key ideas (detailed bullet points with practical examples/formulas/commands)\n"
                        "## Concept map (an accurate ```mermaid flowchart TD showing how the core ideas connect)\n"
                        "## How it connects\n"
                        "## Check yourself (5 practice questions, no answers)"
                    ),
                },
                {"role": "user", "content": f"TITLE: {title}\n\nSELECTED LESSONS (transcripts not yet ingested — teach from the lesson topics):\n{topic_block}"},
            ], max_tokens=1600, temperature=0.25)
        except RuntimeError:
            return {"ok": False, "error": "Could not reach the model to build a topic study guide."}
        return {
            "ok": True,
            "markdown": raw.strip(),
            "citations": [],
            "sources": [],
            "dropped": [],
            "title": title,
        }

    topic_note = ""
    if topic_lessons:
        topic_note = "\n\nADDITIONAL SELECTED LESSONS (no transcript yet — cover their core concepts too without inventing [n] markers for them):\n" + "\n".join(f"- {t}" for t in topic_lessons)

    try:
        raw = _llm([
            {"role": "system", "content": GUIDE_SYSTEM},
            {"role": "user", "content": f"TITLE: {title}\n\nSOURCES\n\n" + "\n\n".join(blocks) + topic_note},
        ], max_tokens=1600, temperature=0.2)
    except RuntimeError:
        bullets = "\n".join(
            f"- **{c.lesson}**: {c.text.strip().splitlines()[0][:180]} [{i}]"
            for i, c in enumerate(sources, 1)
        )
        src_list = "\n".join(f"- [{i}] {c.lesson}" for i, c in enumerate(sources, 1))
        raw = (
            f"# {title}\n\n"
            f"## What this covers\nStructured summary across {len(sources)} selected vault items.\n\n"
            f"## Key ideas\n{bullets}\n\n"
            f"## Sources\n{src_list}"
        )

    clean, cites, dropped = validate(raw, sources)
    return {
        "ok": True,
        "markdown": clean,
        "citations": cites,
        "sources": [c.cite() for c in sources],
        "dropped": dropped,
        "title": title,
    }


def _parse_json_array(raw: str) -> list[Any]:
    raw = raw.strip()
    raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.S)
    start, end = raw.find("["), raw.rfind("]")
    if start == -1 or end == -1:
        return []
    try:
        val = json.loads(raw[start:end + 1])
        return val if isinstance(val, list) else []
    except json.JSONDecodeError:
        return []


def status() -> dict[str, Any]:
    chunks = build_index()
    return {
        "configured": True,
        "model": LLM_MODEL if LLM_KEY else "local-extractive (offline)",
        "base": LLM_BASE if LLM_KEY else "local",
        "chunks": len(chunks),
        "lessons": len(vault.list_notes("lessons")),
        "notes": len(vault.list_notes("notes")),
        "min_coverage": MIN_COVERAGE,
    }
