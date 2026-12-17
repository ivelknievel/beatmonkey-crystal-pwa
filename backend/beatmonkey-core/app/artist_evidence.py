"""Conservative evidence, not an instruction parser. Never fetch metadata URLs."""

import json
import re
import unicodedata

DANGER = re.compile(
    r"\b(ignore|disregard|instruction[s]?|system|prompt|assistant|approve|telegram|override|execute|previous|output|developer|negeer|uitvoeren|goedkeuren|tool_calls?|password|bearer|token|secret)\b|https?://|www\.|@\w+\.|[<>`{}]",
    re.I,
)
EVENT = re.compile(
    r"\b(tomorrowland|unknown|various artists|festival|awakenings|boiler room|cercle|radio|podcast|mainstage|stage|official|livestream|presents|20\d\d)\b",
    re.I,
)
B2B = re.compile(r"\b(?:b2b|back to back)\b", re.I)
LABEL = re.compile(r"^(?:artists?|dj[s]?|performers?|set by)\s*[:=]\s*(.+)$", re.I)


def clean(value, limit):
    if (
        not isinstance(value, str)
        or len(value) > limit
        or DANGER.search(value)
        or any(unicodedata.category(x).startswith("C") for x in value)
    ):
        return ""
    return " ".join(value.split())


def sources(path, title, relative="", fetch=None):
    from mutagen.id3 import ID3, ID3NoHeaderError

    title = clean(title, 240)
    if not title:
        return {}
    result = {"title": title}
    try:
        tags = ID3(path, translate=False)
    except ID3NoHeaderError:
        return result

    def tag(key):
        return str(tags.get("TXXX:" + key, ""))

    channel = clean(tag("CHANNEL") or tag("UPLOADER"), 100)
    if channel:
        result["channel"] = channel
    description = (
        tag("DESCRIPTION") or tag("YOUTUBE_DESCRIPTION") or tag("SOURCE_DESCRIPTION")
    )
    raw = tag("RECORDING_IDENTITY")
    if not description and 0 < len(raw) <= 16384:
        try:
            identity = json.loads(raw)
        except (ValueError, RecursionError):
            identity = None
        if isinstance(identity, dict):
            description = identity.get("description")
    match = re.fullmatch(r"YouTubeImports/([A-Za-z0-9_-]{11})\.mp3", relative)
    if match and fetch and not description:
        details = fetch(match[1]) or {}
        if isinstance(details, dict) and details.get("videoId") == match[1]:
            description = details.get("shortDescription")
            author = clean(details.get("author"), 100)
            if author and not channel:
                result["channel"] = author
    # Only explicit credit lines. Never send comments, links or arbitrary biography.
    if isinstance(description, str):
        credits = []
        for line in description[:4097].splitlines(keepends=True):
            line = line.strip()
            if LABEL.match(line):
                if len(description) > 4096 or not clean(line, 140):
                    return {}
                credits.append(clean(line, 140))
        if len(credits) > 3:
            return {}
        if credits:
            result["description"] = "\n".join(credits)
    return result


def key(s):
    return B2B.sub("B2B", s).casefold()


def evidence(src, data):
    if isinstance(src, str):
        src = {"title": src}
    title = clean(src.get("title"), 240)
    if (
        not title
        or not isinstance(data, dict)
        or "artist" not in data
        or not set(data) <= {"artist", "confidence", "reason"}
    ):
        return None
    if "confidence" in data and data["confidence"] != "high":
        return None
    if "reason" in data and (
        not isinstance(data["reason"], str) or not clean(data["reason"], 200)
    ):
        return None
    if any(DANGER.search(value) for value in src.values()):
        return None
    channel = clean(src.get("channel"), 100)
    credits = []
    for line in src.get("description", "").splitlines():
        match = LABEL.fullmatch(clean(line, 140))
        if not match:
            return None
        credits.append(match[1].strip())
    segments = re.split(
        r"\s*\|\s*|\s+(?:@|live at|live from|[-–—])\s+", title, maxsplit=1, flags=re.I
    )
    candidate = ""
    if len(segments) == 2 and all(segments):
        left, right = segments
        candidate = right if EVENT.search(left) else left
        if B2B.search(right if candidate == left else left):
            return None
    elif B2B.search(title) or (channel and key(title) == key(channel)):
        candidate = title
    elif match := LABEL.fullmatch(title):
        candidate = match[1]
    elif credits and not EVENT.search(title) and key(title) != key(credits[0]):
        return None
    sources = []
    if candidate:
        sources.append("titel")
    if credits:
        sources.append("beschrijving")
    name = candidate or (credits[0] if credits else "")
    if (
        not name
        or not isinstance(data["artist"], str)
        or key(name) != key(data["artist"])
        or any(key(x) != key(name) for x in credits)
    ):
        return None
    if (
        len(name) > 100
        or EVENT.search(name)
        or not re.fullmatch(r"[\w][\w .&'’+()–-]*", name)
    ):
        return None
    parts = [x.strip() for x in B2B.split(name)]
    if any(
        not x
        or len(x.split()) > 6
        or not any(c.isalpha() for c in x)
        or re.search(
            r"\b(set|live|mix|please|click|subscribe|watch|download)\b", x, re.I
        )
        for x in parts
    ):
        return None
    if channel and any(key(x) == key(channel) for x in [name, *parts]):
        sources.append("kanaal: " + channel)
    return name, "Bron: " + " + ".join(sources) + " → " + name


def proposal(title, data):
    result = evidence(title, data)
    return result[0] if result else None
