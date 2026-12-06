"""Per-request authorization against the real user's Subsonic account.

Never accept a server URL or upstream credentials from a client. No secrets or
upstream bodies are logged or returned. The Navidrome database is read-only.
"""
import base64
import hashlib
import json
import secrets
import sqlite3
from urllib.parse import quote

import httpx
from fastapi import HTTPException
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_URL = 'https://music.cyberspeeze.online/rest/getSong.view'
_MAX_RESPONSE = 65536


def _decrypt(value):
    try:
        raw = base64.b64decode(value, validate=True)
        if len(raw) < 28: return None
        key = hashlib.sha256(b'just for obfuscation').digest()
        return AESGCM(key).decrypt(raw[:12], raw[12:], None).decode('utf-8')
    except Exception:
        return None


class SubsonicAuthorizer:
    def __init__(self, nav_db_path, *, decrypt=_decrypt, transport=None):
        self.nav_db_path = nav_db_path
        self.decrypt = decrypt
        self.transport = transport

    def _identity(self, claims, song_id):
        uid = claims.get('user_id')
        sub = claims.get('sub')
        if not isinstance(uid, str) or not uid or sub != uid:
            return None
        try:
            with sqlite3.connect('file:' + quote(self.nav_db_path, safe='/') + '?mode=ro', uri=True) as db:
                rows = db.execute('''SELECT u.id,u.user_name,u.password,u.is_admin,m.library_id
                    FROM user AS u JOIN media_file AS m ON m.id=? AND COALESCE(m.missing,0)=0
                    WHERE u.id=? AND (u.is_admin=1 OR EXISTS
                      (SELECT 1 FROM user_library AS ul WHERE ul.user_id=u.id AND ul.library_id=m.library_id))''',
                    (song_id, uid)).fetchall()
        except sqlite3.Error as exc:
            raise HTTPException(503, 'Authorization service unavailable') from exc
        if len(rows) != 1: return None
        identity = rows[0]
        if not identity[1] or not identity[2] or claims.get('user_name') != identity[1]:
            return None
        return identity

    async def authorize(self, claims, song_id):
        before = self._identity(claims, song_id)
        if not before: raise HTTPException(404, 'Recording not found')
        password = self.decrypt(before[2])
        if not password: raise HTTPException(404, 'Recording not found')
        salt = secrets.token_hex(16)
        token = hashlib.md5((password + salt).encode('utf-8')).hexdigest()  # Subsonic protocol
        form = {'u':before[1], 't':token, 's':salt, 'v':'1.16.1', 'c':'beatmonkey-share', 'f':'json', 'id':song_id}
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=False, trust_env=False, transport=self.transport) as client:
                async with client.stream('POST', _URL, data=form) as response:
                    if response.status_code != 200: raise HTTPException(503, 'Authorization service unavailable')
                    body = bytearray()
                    async for chunk in response.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > _MAX_RESPONSE: raise HTTPException(503, 'Authorization service unavailable')
            parsed = json.loads(body)
            result = parsed.get('subsonic-response')
            if not isinstance(result, dict): raise ValueError('bad response')
            if result.get('status') == 'failed': raise HTTPException(404, 'Recording not found')
            song = result.get('song')
            if result.get('status') != 'ok' or not isinstance(song, dict): raise ValueError('bad response')
            if song.get('id') != song_id: raise HTTPException(404, 'Recording not found')
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(503, 'Authorization service unavailable') from exc
        # A deleted/renamed user or changed password invalidates the in-flight check.
        if self._identity(claims, song_id) != before:
            raise HTTPException(404, 'Recording not found')
