"""Opt-in report API. Worker is deliberately not started by ASGI."""

import os, re, time, json, sqlite3, secrets, hashlib, shutil, tempfile
from app.artist_evidence import evidence, proposal, sources, clean
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field


class Report(BaseModel):
    model_config = ConfigDict(extra="forbid")
    song_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    kind: Literal["missing", "incorrect"]


def router(auth, queue=None):
    r = APIRouter()

    @r.post("/api/artist/report", status_code=202)
    def report(body: Report, user: dict = Depends(auth)):
        uid = user.get("user_id") or user.get("sub")
        if not uid or user.get("scope") == "cast-stream":
            raise HTTPException(401)
        if queue is None and os.getenv("ARTIST_REPORTS") != "1":
            raise HTTPException(503)
        (queue or configured()).submit(uid, body)
        return {"ok": True}

    return r


def configured():
    return Queue(
        Path("/data/artist-reports.sqlite"),
        Path(os.getenv("NAVIDROME_DB_PATH", "/navidrome_data/navidrome.db")),
        Path("/music"),
        int(os.environ["ARTIST_LIBRARY_ID"]),
    )


def valid(name):
    return (
        isinstance(name, str)
        and bool(re.fullmatch(r"[\w][\w .&'’+()–-]{0,99}", name))
        and name == name.strip()
    )


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def sync_dir(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class Stale(Exception):
    pass


class Queue:
    def __init__(self, path, nav, root, library):
        self.path, self.nav, self.root, self.library = (
            path,
            nav,
            root.resolve(),
            library,
        )
        with self.tx() as c:
            c.execute(
                """create table if not exists jobs(id text primary key,uid text,song text,kind text,created integer,state text,snapshot text,sha text,artist text,message integer,nonce text,updated integer,result text)"""
            )
            if "evidence" not in {r[1] for r in c.execute("pragma table_info(jobs)")}:
                c.execute("alter table jobs add column evidence text")
            c.execute("create index if not exists recent on jobs(song,created)")
            c.execute("create index if not exists rate on jobs(uid,created)")

    @contextmanager
    def tx(self):
        with closing(sqlite3.connect(self.path, timeout=10)) as c, c:
            c.row_factory = sqlite3.Row
            c.execute("begin immediate")
            yield c

    def rows(self):
        with self.tx() as c:
            return [dict(r) for r in c.execute("select * from jobs order by rowid")]

    def lookup(self, uid, song):
        with closing(sqlite3.connect(self.nav.as_uri() + "?mode=ro", uri=True)) as c:
            c.row_factory = sqlite3.Row
            row = c.execute(
                """select m.id,m.title,m.artist,m.album,m.album_id,m.path,m.library_id from media_file m join user_library u on m.library_id=u.library_id where m.id=? and u.user_id=? and m.library_id=? and m.missing=0""",
                (song, uid, self.library),
            ).fetchone()
            if not row:
                raise Stale()
            return dict(row)

    def submit(self, uid, body):
        try:
            row = self.lookup(uid, body.song_id)
        except Stale:
            raise HTTPException(404)
        now = int(time.time())
        with self.tx() as c:
            if c.execute(
                "select 1 from jobs where song=? and (created>? or state not in ('done','rejected','stale','expired','failed'))",
                (body.song_id, now - 86400),
            ).fetchone():
                return
            if (
                c.execute(
                    "select count(*) from jobs where uid=? and created>?",
                    (uid, now - 3600),
                ).fetchone()[0]
                >= 5
            ):
                raise HTTPException(429)
            c.execute(
                "insert into jobs(id,uid,song,kind,created,state,snapshot,updated) values(?,?,?,?,?,'queued',?,?)",
                (
                    secrets.token_hex(12),
                    uid,
                    body.song_id,
                    body.kind,
                    now,
                    json.dumps(row),
                    now,
                ),
            )

    def target(self, j):
        row = self.lookup(j["uid"], j["song"])
        if row != json.loads(j["snapshot"]):
            raise Stale()
        p = self.root / row["path"]
        real = p.resolve(strict=True)
        if (
            real != p
            or not real.is_relative_to(self.root)
            or not p.is_file()
            or p.stat().st_nlink != 1
            or p.suffix.lower() != ".mp3"
        ):
            raise Stale()
        if j["sha"] and digest(p) != j["sha"]:
            raise Stale()
        return p

    def change(self, j, state, **fields):
        fields.update(state=state, updated=int(time.time()))
        with self.tx() as c:
            sql = ",".join(k + "=?" for k in fields)
            return (
                c.execute(
                    "update jobs set " + sql + " where id=? and state=? and nonce is ?",
                    (*fields.values(), j["id"], j["state"], j["nonce"]),
                ).rowcount
                == 1
            )

    def decide(self, update, owner):
        cb = update.get("callback_query", {})
        msg = cb.get("message") or update.get("message", {})
        chat = msg.get("chat", {})
        if (
            owner <= 0
            or chat.get("type") != "private"
            or chat.get("id") != owner
            or (cb or msg).get("from", {}).get("id") != owner
        ):
            return False
        if cb:
            action, _, nonce = cb.get("data", "").partition(":")
            mid = msg.get("message_id")
            state = "review"
        else:
            mid = msg.get("reply_to_message", {}).get("message_id")
            state = "editing"
            action = "replace"
            name = msg.get("text", "")
            if not valid(name) or msg.get("edit_date"):
                return False
        with self.tx() as c:
            row = c.execute(
                "select * from jobs where state=? and message=?", (state, mid)
            ).fetchone()
        if not row or time.time() - row["created"] > 86400:
            return False
        j = dict(row)
        if cb and (
            not nonce.isascii()
            or not secrets.compare_digest(j["nonce"], nonce)
            or action not in ("approve", "edit", "reject")
        ):
            return False
        if action == "reject":
            return self.change(j, "rejected")
        if action == "edit":
            return self.change(j, "editing")
        if action == "replace":
            return self.change(
                j,
                "notify",
                artist=name,
                message=None,
                nonce=None,
                evidence="Aangepast door eigenaar; opnieuw beoordelen.",
            )
        if not valid(j["artist"]):
            return False
        return self.change(j, "approved")

    def step(self, j, model, send, scan, research, fetch=None):
        state = j["state"]
        row = json.loads(j["snapshot"])
        if (
            state in ("queued", "notify", "review", "editing", "approved")
            and time.time() - j["created"] > 86400
        ):
            return self.change(j, "expired")
        if state not in (
            "queued",
            "notify",
            "approved",
            "index",
            "verifying",
            "research",
        ):
            return
        try:
            if state == "queued":
                p = self.target(j)
                sha = digest(p)
                src = sources(p, row["title"], row["path"], fetch)
                result = evidence(src, model(src)) if src else None
                name, proof = result or (None, "Onvoldoende of tegenstrijdig bewijs.")
                self.change(
                    j,
                    "notify",
                    sha=sha,
                    artist=name if name != row["artist"] else None,
                    evidence=proof,
                    result=None,
                )
            elif state == "notify":
                self.target(j)
                nonce = j["nonce"] or secrets.token_hex(16)
                if not j["nonce"]:
                    if not self.change(j, "notify", nonce=nonce):
                        return
                    j = dict(j, nonce=nonce)
                actions = (["approve"] if j["artist"] else []) + ["edit", "reject"]
                text = (
                    "Artiestmelding "
                    + j["kind"]
                    + " · "
                    + j["song"]
                    + "\nTitel: "
                    + json.dumps(clean(row["title"], 240) or "afgeschermd")
                    + "\nHuidig: "
                    + json.dumps(clean(row["artist"], 120) or "onbekend")
                    + "\nVoorstel: "
                    + (j["artist"] or "onzeker")
                    + "\n"
                    + (j["evidence"] or "Geen bewijs opgeslagen.")
                    + "\nAanpassen: klik en antwoord op dit bericht met de naam. Daarna opnieuw goedkeuren."
                )
                mid = send(text, [(a, a + ":" + nonce) for a in actions])
                if type(mid) is int and mid > 0:
                    self.change(j, "review", message=mid, nonce=nonce)
            elif state == "approved":
                if not self.change(j, "writing"):
                    return
                j = dict(j, state="writing")
                p = self.target(j)
                self.write(j, p)
                self.change(j, "index", result=digest(p))
            elif state in ("index", "verifying"):
                if time.time() - j["updated"] > 600:
                    return self.change(j, "manual")
                current = self.lookup(j["uid"], j["song"])
                if (
                    current["path"] != row["path"]
                    or digest(self.root / current["path"]) != j["result"]
                ):
                    raise Stale()
                if current["artist"] != j["artist"]:
                    if state == "index":
                        scan()
                        self.change(j, "verifying")
                    return
                self.change(j, "research")
            else:
                current = self.lookup(j["uid"], j["song"])
                if current["artist"] != j["artist"] or current["path"] != row["path"]:
                    raise Stale()
                report_id = research(current)
                self.change(j, "done", result=report_id)
        except (Stale, FileNotFoundError):
            self.change(
                j, "manual" if state in ("index", "verifying", "research") else "stale"
            )
        except Exception as exc:
            if j["state"] == "writing":
                self.change(j, "manual")
            elif state == "queued" and getattr(exc, "inference_status", None):
                self.change(
                    j, "queued", result="inference_error:" + exc.inference_status
                )
            raise

    def write(self, j, p):
        from mutagen.id3 import ID3, TPE1, ID3NoHeaderError

        if not valid(j["artist"]):
            raise Stale()
        backup = self.path.parent / "artist-backups"
        backup.mkdir(mode=0o700, exist_ok=True)
        dst = backup / (j["id"] + ".mp3")
        with dst.open("xb") as f, p.open("rb") as src:
            shutil.copyfileobj(src, f)
            f.flush()
            os.fsync(f.fileno())
        if digest(dst) != j["sha"]:
            raise Stale()
        sync_dir(backup)
        sync_dir(backup.parent)
        with tempfile.NamedTemporaryFile(dir=p.parent, delete=False) as t:
            tmp = Path(t.name)
        try:
            st = p.stat()
            shutil.copyfile(dst, tmp)
            try:
                tags = ID3(tmp, translate=False)
                version = tags.version[1]
            except ID3NoHeaderError:
                from mutagen.mp3 import MP3

                MP3(tmp)  # validate actual audio before initializing a new header
                tags, version = ID3(), 4
            if version not in (3, 4):
                raise Stale()
            tags.setall("TPE1", [TPE1(encoding=1, text=[j["artist"]])])
            tags.save(tmp, v2_version=version)
            if (tmp.stat().st_uid, tmp.stat().st_gid) != (st.st_uid, st.st_gid):
                os.chown(tmp, st.st_uid, st.st_gid)
            os.chmod(tmp, st.st_mode & 0o777)
            with tmp.open("rb") as f:
                os.fsync(f.fileno())
            if str(ID3(tmp)["TPE1"]) != j["artist"] or self.target(j) != p:
                raise Stale()
            os.replace(tmp, p)
            sync_dir(p.parent)
        finally:
            tmp.unlink(missing_ok=True)
