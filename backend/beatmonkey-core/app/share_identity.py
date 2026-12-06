"""Bounded recording identities for links. Provider IDs are aliases, never grants.

A checked operator/migration may explicitly rebind an alias. We never infer a
match from title, artist or path, or mutate the Navidrome database.
"""
import re
import sqlite3
import uuid
from typing import Callable, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field


RECORDING_ID = re.compile(r"^bm_[0-9a-f]{32}$")


def install_schema(conn: sqlite3.Connection) -> None:
    conn.executescript("""
      CREATE TABLE IF NOT EXISTS share_recordings (
        recording_id TEXT PRIMARY KEY,
        current_song_id TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS share_recording_aliases (
        provider TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        recording_id TEXT NOT NULL REFERENCES share_recordings(recording_id),
        PRIMARY KEY (provider, kind, provider_id)
      );
    """)


def rebind_song(conn: sqlite3.Connection, recording_id: str, *, old_id: str, new_id: str) -> None:
    """Apply an already independently verified one-to-one migration relation.

    This is deliberately not exposed via HTTP. Caller must hold a transaction,
    verify both source/target identities and ensure only one migration executor.
    """
    current = conn.execute("SELECT current_song_id FROM share_recordings WHERE recording_id=?", (recording_id,)).fetchone()
    if not current or current[0] != old_id or not new_id or new_id == old_id:
        raise ValueError("invalid or stale migration relation")
    owner = conn.execute("SELECT recording_id FROM share_recording_aliases WHERE provider='navidrome' AND kind='song' AND provider_id=?", (new_id,)).fetchone()
    if owner and owner[0] != recording_id:
        raise ValueError("new alias belongs to another recording")
    owner = conn.execute("SELECT recording_id FROM share_recordings WHERE current_song_id=?", (new_id,)).fetchone()
    if owner and owner[0] != recording_id:
        raise ValueError("new song belongs to another recording")
    conn.execute("INSERT OR IGNORE INTO share_recording_aliases(provider,kind,provider_id,recording_id) VALUES('navidrome','song',?,?)", (new_id, recording_id))
    conn.execute("UPDATE share_recordings SET current_song_id=? WHERE recording_id=?", (new_id, recording_id))


class CreateRecording(BaseModel):
    kind: Literal['song', 'album']
    id: str = Field(min_length=1, max_length=128)


def create_share_identity_router(core_db_path: str, nav_db_path: str, current_user_dependency: Callable, authorizer=None) -> APIRouter:
    if authorizer is None:
        from app.share_access import NavidromeLibraryAuthorizer
        authorizer = NavidromeLibraryAuthorizer(nav_db_path)
    router = APIRouter(prefix='/api/share/recordings')

    def bearer_user(request: Request, user: dict = Depends(current_user_dependency)):
        # Do not let the general-purpose legacy query/cookie fallback carry
        # credentials for these endpoints. Never put tokens in share links.
        auth = request.headers.get('authorization', '')
        if not auth.lower().startswith('bearer ') or not auth[7:].strip():
            raise HTTPException(401, 'Authentication required', headers={'Cache-Control':'no-store'})
        return user

    def nav_conn() -> sqlite3.Connection:
        # uri quoting and mode=ro prevent creation and writes.
        return sqlite3.connect('file:' + quote(nav_db_path, safe='/') + '?mode=ro', uri=True)

    def active_song(kind: str, provider_id: str) -> str:
        try:
            with nav_conn() as db:
                if kind == 'song':
                    rows = db.execute("SELECT id FROM media_file WHERE id=? AND COALESCE(missing,0)=0 LIMIT 2", (provider_id,)).fetchall()
                else:
                    rows = db.execute("SELECT id FROM media_file WHERE album_id=? AND COALESCE(missing,0)=0 LIMIT 2", (provider_id,)).fetchall()
        except sqlite3.Error as exc:
            raise HTTPException(503, 'Recording service unavailable') from exc
        if len(rows) > 1:
            raise HTTPException(404, 'Recording not found')
        if not rows:
            raise HTTPException(404, 'Recording not found')
        return rows[0][0]

    @router.post('')
    async def create(body: CreateRecording, response: Response, user: dict = Depends(bearer_user)):
        response.headers['Cache-Control'] = 'no-store'
        song_id = active_song(body.kind, body.id)
        await authorizer.authorize(user, song_id)
        if active_song(body.kind, body.id) != song_id:
            raise HTTPException(404, 'Recording not found')
        try:
            with sqlite3.connect(core_db_path, timeout=5) as db:
                db.execute('BEGIN IMMEDIATE')
                row = db.execute("SELECT recording_id FROM share_recording_aliases WHERE provider='navidrome' AND kind='song' AND provider_id=?", (song_id,)).fetchone()
                if row:
                    recording_id = row[0]
                    current = db.execute('SELECT current_song_id FROM share_recordings WHERE recording_id=?', (recording_id,)).fetchone()
                    if not current or current[0] != song_id:
                        raise HTTPException(409, 'Recording alias is not current')
                else:
                    recording_id = 'bm_' + uuid.uuid4().hex
                    db.execute('INSERT INTO share_recordings(recording_id,current_song_id) VALUES(?,?)', (recording_id, song_id))
                    db.execute("INSERT INTO share_recording_aliases(provider,kind,provider_id,recording_id) VALUES('navidrome','song',?,?)", (song_id, recording_id))
                return {'recording_id': recording_id}
        except sqlite3.Error as exc:
            raise HTTPException(503, 'Recording service unavailable') from exc

    @router.get('/{recording_id}')
    async def resolve(recording_id: str, response: Response, user: dict = Depends(bearer_user)):
        response.headers['Cache-Control'] = 'no-store'
        if not RECORDING_ID.fullmatch(recording_id):
            raise HTTPException(404, 'Recording not found')
        try:
            with sqlite3.connect(core_db_path) as db:
                row = db.execute('SELECT current_song_id FROM share_recordings WHERE recording_id=?', (recording_id,)).fetchone()
        except sqlite3.Error as exc:
            raise HTTPException(503, 'Recording service unavailable') from exc
        if not row:
            raise HTTPException(404, 'Recording not found')
        song_id = active_song('song', row[0])
        await authorizer.authorize(user, song_id)
        # Rebinding while awaiting the upstream check must not disclose a stale ID.
        try:
            with sqlite3.connect(core_db_path) as db:
                current = db.execute('SELECT current_song_id FROM share_recordings WHERE recording_id=?', (recording_id,)).fetchone()
        except sqlite3.Error as exc:
            raise HTTPException(503, 'Recording service unavailable') from exc
        if not current or current[0] != song_id or active_song('song', song_id) != song_id:
            raise HTTPException(404, 'Recording not found')
        return {'song_id': song_id}

    return router
