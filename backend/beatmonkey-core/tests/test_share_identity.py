import sqlite3
import tempfile
import unittest
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient


class ShareIdentityTests(unittest.TestCase):
    def setUp(self):
        from app.share_identity import create_share_identity_router, install_schema
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.core = str(Path(self.tmp.name) / "core.db")
        self.nav = str(Path(self.tmp.name) / "nav.db")
        with sqlite3.connect(self.core) as conn:
            install_schema(conn)
        with sqlite3.connect(self.nav) as conn:
            conn.executescript("""
              CREATE TABLE media_file(id TEXT PRIMARY KEY, album_id TEXT, missing INTEGER DEFAULT 0);
              INSERT INTO media_file VALUES ('song-a','album-one',0),('song-b','album-two',0),('song-c','album-two',0),('gone','album-gone',1);
            """)
        def current_user(request: Request):
            value = request.headers.get("Authorization", "")
            if value not in ("Bearer alice", "Bearer bob"):
                raise HTTPException(401, "auth required")
            return {"user_id": value[7:]}
        self.app = FastAPI()
        class AllowFixture:
            async def authorize(self, user, song_id): pass
        self.app.include_router(create_share_identity_router(self.core, self.nav, current_user, AllowFixture()))
        self.client = TestClient(self.app)
        self.alice = {"Authorization": "Bearer alice"}
        self.bob = {"Authorization": "Bearer bob"}

    def create(self, **payload):
        return self.client.post('/api/share/recordings', headers=self.alice, json=payload)

    def test_authentication_and_idempotent_song_identity(self):
        self.assertEqual(self.client.post('/api/share/recordings', json={"kind":"song","id":"song-a"}).status_code, 401)
        first = self.create(kind='song', id='song-a')
        self.assertEqual(first.status_code, 200)
        stable = first.json()['recording_id']
        self.assertRegex(stable, r'^bm_[0-9a-f]{32}$')
        self.assertEqual(self.create(kind='song', id='song-a').json()['recording_id'], stable)
        self.assertEqual(self.client.get('/api/share/recordings/' + stable).status_code, 401)
        response = self.client.get('/api/share/recordings/' + stable, headers=self.bob)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'song_id':'song-a'})
        self.assertEqual(response.headers['cache-control'], 'no-store')

    def test_album_is_resolved_only_when_unique_and_active(self):
        self.assertEqual(self.create(kind='album', id='album-two').status_code, 404)
        self.assertEqual(self.create(kind='album', id='album-gone').status_code, 404)
        self.assertEqual(self.create(kind='song', id='gone').status_code, 404)
        by_album = self.create(kind='album', id='album-one')
        self.assertEqual(by_album.status_code, 200)
        self.assertEqual(by_album.json()['recording_id'], self.create(kind='song', id='song-a').json()['recording_id'])
        self.assertEqual(self.create(kind='song', id='album-one').status_code, 404)
        self.assertEqual(self.create(kind='bad', id='song-a').status_code, 422)

    def test_missing_current_recording_and_conflicting_aliases_fail_closed(self):
        stable = self.create(kind='song', id='song-a').json()['recording_id']
        with sqlite3.connect(self.nav) as conn:
            conn.execute("UPDATE media_file SET missing=1 WHERE id='song-a'")
        self.assertEqual(self.client.get('/api/share/recordings/' + stable, headers=self.alice).status_code, 404)
        self.assertEqual(self.client.get('/api/share/recordings/bm_00000000000000000000000000000000', headers=self.alice).status_code, 404)
        self.assertEqual(self.client.get('/api/share/recordings/bad', headers=self.alice).status_code, 404)

    def test_old_new_alias_is_explicit_and_never_heuristic(self):
        from app.share_identity import rebind_song
        stable = self.create(kind='song', id='song-a').json()['recording_id']
        with sqlite3.connect(self.nav) as conn:
            conn.execute("UPDATE media_file SET id='song-new' WHERE id='song-a'")
        with sqlite3.connect(self.core) as conn:
            rebind_song(conn, stable, old_id='song-a', new_id='song-new')
        self.assertEqual(self.client.get('/api/share/recordings/' + stable, headers=self.alice).json(), {'song_id':'song-new'})
        self.assertEqual(self.create(kind='song', id='song-new').json()['recording_id'], stable)
        other = self.create(kind='song', id='song-b').json()['recording_id']
        with sqlite3.connect(self.core) as conn:
            with self.assertRaises(ValueError):
                rebind_song(conn, other, old_id='song-b', new_id='song-new')

if __name__ == '__main__':
    unittest.main()
