"""Share authorization must not depend on Navidrome password storage.

The Navidrome fixture deliberately has NO password column: if any code path
selected or decrypted a password, these tests would fail.
"""
import sqlite3
import tempfile
import unittest
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from app.share_access import NavidromeLibraryAuthorizer
from app.share_identity import create_share_identity_router, install_schema

PRIVATE = ('private-song', 'other-song', 'album-x')


class NoPasswordAccessBoundary(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.core = str(Path(self.tmp.name) / 'core.db')
        self.nav = str(Path(self.tmp.name) / 'nav.db')
        with sqlite3.connect(self.core) as db:
            install_schema(db)
        with sqlite3.connect(self.nav) as db:
            db.executescript("""
              CREATE TABLE user(id TEXT PRIMARY KEY, user_name TEXT, is_admin INTEGER);
              CREATE TABLE user_library(user_id TEXT, library_id INTEGER);
              CREATE TABLE media_file(id TEXT PRIMARY KEY, album_id TEXT, missing INTEGER, library_id INTEGER);
              INSERT INTO user VALUES ('a','alice',0),('b','bob',0),('r','root',1);
              INSERT INTO user_library VALUES ('a',1),('b',2);
              INSERT INTO media_file VALUES ('private-song','album-x',0,1),('other-song','album-y',0,2),('gone-song','album-z',1,1);
            """)
        self.statements = []
        self.access = NavidromeLibraryAuthorizer(self.nav)
        original_connect = self.access._connect

        def traced_connect():
            conn = original_connect()
            conn.set_trace_callback(self.statements.append)
            return conn
        self.access._connect = traced_connect

        # No network at all: any HTTP client use is a test failure.
        def no_network(*args, **kwargs):
            raise AssertionError('authorization must not use the network')
        self._orig_async_client = httpx.AsyncClient
        httpx.AsyncClient = no_network
        self.addCleanup(setattr, httpx, 'AsyncClient', self._orig_async_client)

        claims = {
            'a': {'user_id': 'a', 'sub': 'a', 'user_name': 'alice'},
            'b': {'user_id': 'b', 'sub': 'b', 'user_name': 'bob', 'is_admin': True},  # JWT admin claim is not trusted
            'r': {'user_id': 'r', 'sub': 'r', 'user_name': 'root'},
            'spoof': {'user_id': 'a', 'sub': 'b', 'user_name': 'alice'},
            'renamed': {'user_id': 'a', 'sub': 'a', 'user_name': 'bob'},
        }

        def current(request: Request):
            key = request.headers.get('authorization', '')[7:]
            if key not in claims:
                raise HTTPException(401, 'unauthorized')
            return claims[key]
        app = FastAPI()
        app.include_router(create_share_identity_router(self.core, self.nav, current, self.access))
        self.client = TestClient(app)

    def h(self, who):
        return {'authorization': 'Bearer ' + who}

    def create(self, who='a', song='private-song'):
        return self.client.post('/api/share/recordings', headers=self.h(who), json={'kind': 'song', 'id': song})

    def resolve(self, rid, who='a'):
        return self.client.get('/api/share/recordings/' + rid, headers=self.h(who))

    def assert_denied(self, response, status=404):
        self.assertEqual(response.status_code, status, response.text)
        for private in PRIVATE:
            self.assertNotIn(private, response.text)

    def test_owner_creates_and_resolves_without_password_or_network(self):
        created = self.create()
        self.assertEqual(created.status_code, 200)
        rid = created.json()['recording_id']
        self.assertEqual(self.resolve(rid).json(), {'song_id': 'private-song'})
        self.assertTrue(self.statements, 'authorization must have queried the database')
        self.assertFalse([s for s in self.statements if 'password' in s.lower()])

    def test_logged_in_user_without_library_gets_nothing_via_valid_link(self):
        rid = self.create().json()['recording_id']
        self.assert_denied(self.create('b'))
        self.assert_denied(self.resolve(rid, 'b'))

    def test_admin_comes_from_database_not_from_jwt(self):
        rid = self.create().json()['recording_id']
        self.assertEqual(self.resolve(rid, 'r').json(), {'song_id': 'private-song'})
        self.assert_denied(self.resolve(rid, 'b'))  # carries is_admin=True in claims, DB says 0

    def test_spoofed_or_renamed_identity_fails_closed(self):
        rid = self.create().json()['recording_id']
        self.assert_denied(self.resolve(rid, 'spoof'))
        self.assert_denied(self.resolve(rid, 'renamed'))

    def test_revocation_is_immediate(self):
        rid = self.create().json()['recording_id']
        with sqlite3.connect(self.nav) as db:
            db.execute("DELETE FROM user_library WHERE user_id='a'")
        self.assert_denied(self.resolve(rid))
        self.assert_denied(self.create())
        with sqlite3.connect(self.nav) as db:
            db.execute("INSERT INTO user_library VALUES ('a',1)")
            db.execute("DELETE FROM user WHERE id='a'")
        self.assert_denied(self.resolve(rid))

    def test_missing_file_is_not_shareable(self):
        self.assert_denied(self.create(song='gone-song'))

    def test_schema_drift_fails_closed_with_503(self):
        rid = self.create().json()['recording_id']
        with sqlite3.connect(self.nav) as db:
            db.execute('ALTER TABLE user_library RENAME TO user_library_v2')
        self.assert_denied(self.resolve(rid), 503)
        self.assert_denied(self.create(), 503)

    def test_unreadable_database_fails_closed_with_503(self):
        rid = self.create().json()['recording_id']
        Path(self.nav).unlink()
        self.assert_denied(self.resolve(rid), 503)

    def test_rebind_while_authorizing_never_discloses_old_song(self):
        rid = self.create().json()['recording_id']
        real = self.access.authorize

        async def rebinding(claims, song_id):
            with sqlite3.connect(self.core) as db:
                db.execute("UPDATE share_recordings SET current_song_id='other-song' WHERE recording_id=?", (rid,))
            await real(claims, song_id)
        self.access.authorize = rebinding
        self.assert_denied(self.resolve(rid))


if __name__ == '__main__':
    unittest.main()
