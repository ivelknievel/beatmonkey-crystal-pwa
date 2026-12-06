import asyncio
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from urllib.parse import parse_qs
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
import httpx

from app.share_identity import create_share_identity_router, install_schema
from app.share_access import SubsonicAuthorizer

class AccessBoundary(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.core = str(Path(self.tmp.name)/'core.db'); self.nav = str(Path(self.tmp.name)/'nav.db')
        with sqlite3.connect(self.core) as db: install_schema(db)
        with sqlite3.connect(self.nav) as db:
            db.executescript("""CREATE TABLE user(id TEXT PRIMARY KEY, user_name TEXT, password TEXT, is_admin INTEGER);
            CREATE TABLE user_library(user_id TEXT, library_id INTEGER);
            CREATE TABLE media_file(id TEXT PRIMARY KEY, album_id TEXT, missing INTEGER, library_id INTEGER);
            INSERT INTO user VALUES ('a','alice','cipher-a',0),('b','bob','cipher-b',0);
            INSERT INTO user_library VALUES ('a',1);
            INSERT INTO media_file VALUES ('private-song','album',0,1);""")
        self.calls = []
        self.mode = 'ok'
        self.mutate = None
        def upstream(request):
            assert request.url.host == 'music.cyberspeeze.online'
            assert request.url.path == '/rest/getSong.view'
            assert request.method == 'POST'
            assert not request.url.query
            data = parse_qs(request.content.decode())
            self.calls.append(data)
            if self.mutate: self.mutate()
            if self.mode == 'network': raise httpx.ConnectError('sensitive-synthetic-credential')
            if self.mode == 'denied' or data['u'] == ['bob']:
                return httpx.Response(200,json={'subsonic-response':{'status':'failed','error':{'code':70,'message':'private-song'}}})
            if self.mode == 'wrong': return httpx.Response(200,json={'subsonic-response':{'status':'ok','song':{'id':'other'}}})
            return httpx.Response(200,json={'subsonic-response':{'status':'ok','song':{'id':data['id'][0], 'title':'synthetic-private-title'}}})
        transport = httpx.MockTransport(upstream)
        self.access = SubsonicAuthorizer(self.nav, decrypt=lambda x: {'cipher-a':'secret-a','cipher-b':'secret-b'}.get(x), transport=transport)
        def current(request: Request):
            value = request.headers.get('authorization')
            if value not in ('Bearer a','Bearer b'): raise HTTPException(401,'unauthorized')
            ident = value[-1]; return {'user_id':ident,'sub':ident,'user_name':{'a':'alice','b':'bob'}[ident]}
        app = FastAPI(); app.include_router(create_share_identity_router(self.core,self.nav,current,self.access))
        self.client=TestClient(app); self.a={'authorization':'Bearer a'}; self.b={'authorization':'Bearer b'}

    def create(self, headers=None):
        return self.client.post('/api/share/recordings', headers=headers or self.a,json={'kind':'song','id':'private-song'})

    def test_denied_user_gets_no_song_or_metadata_on_either_route(self):
        first=self.create(); self.assertEqual(first.status_code,200); rid=first.json()['recording_id']
        for response in (self.create(self.b),self.client.get('/api/share/recordings/'+rid,headers=self.b)):
            self.assertEqual(response.status_code,404)
            for private in ('private-song','private-title','secret-a','secret-b','cipher-a','cipher-b'):
                self.assertNotIn(private,response.text)
        self.assertEqual(self.calls[-1]['u'],['alice'])
        self.assertNotIn('p',self.calls[-1]); self.assertIn('t',self.calls[-1]); self.assertIn('s',self.calls[-1])

    def test_subsonic_denial_is_enforced_even_with_library_membership(self):
        first=self.create(); rid=first.json()['recording_id']
        self.mode='denied'
        for response in (self.create(),self.client.get('/api/share/recordings/'+rid,headers=self.a)):
            self.assertEqual(response.status_code,404)
            self.assertNotIn('private-song',response.text)

    def test_admin_is_checked_at_database_not_trusted_from_jwt(self):
        with sqlite3.connect(self.nav) as db:
            db.execute("UPDATE user SET is_admin=1 WHERE id='b'")
        self.mode='ok'
        # Upstream still denies Bob, despite admin DB flag.
        self.assertEqual(self.create(self.b).status_code,404)
        self.assertEqual(self.calls[-1]['u'],['bob'])

    def test_network_failure_does_not_create_or_resolve(self):
        first=self.create(); rid=first.json()['recording_id']; self.mode='network'
        for response in (self.create(),self.client.get('/api/share/recordings/'+rid,headers=self.a)):
            self.assertEqual(response.status_code,503)
            self.assertNotIn('sensitive-synthetic-credential',response.text)
            self.assertNotIn('private-song',response.text)

    def test_wrong_song_and_revoked_account_during_request_fail_closed(self):
        first=self.create(); rid=first.json()['recording_id']; self.mode='wrong'
        self.assertEqual(self.client.get('/api/share/recordings/'+rid,headers=self.a).status_code,404)
        self.mode='ok'
        def revoke():
            with sqlite3.connect(self.nav) as db: db.execute("DELETE FROM user WHERE id='a'")
            self.mutate=None
        self.mutate=revoke
        response=self.client.get('/api/share/recordings/'+rid,headers=self.a)
        self.assertEqual(response.status_code,404); self.assertNotIn('private-song',response.text)

    def test_library_revoked_during_request_fails_closed_even_if_upstream_says_ok(self):
        first=self.create(); rid=first.json()['recording_id']
        def revoke():
            with sqlite3.connect(self.nav) as db: db.execute("DELETE FROM user_library WHERE user_id='a'")
            self.mutate=None
        self.mutate=revoke
        response=self.client.get('/api/share/recordings/'+rid,headers=self.a)
        self.assertEqual(response.status_code,404)
        self.assertNotIn('private-song',response.text)
        self.assertEqual(self.create().status_code,404)

    def test_unavailable_password_and_untrusted_claims_never_reach_subsonic(self):
        from app.share_access import SubsonicAuthorizer
        authorizer = SubsonicAuthorizer(self.nav, decrypt=lambda x: None, transport=httpx.MockTransport(lambda r: (_ for _ in ()).throw(AssertionError('unexpected network'))))
        async def run(claims):
            with self.assertRaises(HTTPException) as ctx:
                await authorizer.authorize(claims, 'private-song')
            self.assertEqual(ctx.exception.status_code, 404)
        asyncio.run(run({'sub':'a','user_id':'a','user_name':'alice'}))
        asyncio.run(run({'sub':'b','user_id':'a','user_name':'alice'}))

    def test_rebind_during_network_request_never_discloses_old_song(self):
        first=self.create(); rid=first.json()['recording_id']
        def rebind():
            with sqlite3.connect(self.core) as db:
                db.execute("UPDATE share_recordings SET current_song_id='new-song' WHERE recording_id=?",(rid,))
            self.mutate=None
        self.mutate=rebind
        response=self.client.get('/api/share/recordings/'+rid,headers=self.a)
        self.assertEqual(response.status_code,404)
        self.assertNotIn('private-song',response.text)

    def test_password_change_during_request_fails_closed(self):
        first=self.create(); rid=first.json()['recording_id']
        def switch():
            with sqlite3.connect(self.nav) as db: db.execute("UPDATE user SET password='changed' WHERE id='a'")
            self.mutate=None
        self.mutate=switch
        self.assertEqual(self.client.get('/api/share/recordings/'+rid,headers=self.a).status_code,404)

if __name__ == '__main__': unittest.main()
