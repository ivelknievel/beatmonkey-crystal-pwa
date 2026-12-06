"""Run against sanitized current production source, never real data/network.

Requires BM_PROD_SNAPSHOT pointing at the patched source copy, and pytest
executed in a fresh process with that copy on PYTHONPATH. Fixtures use fake
users, keys, audio identities and a MockTransport.
"""
import base64
import hashlib
import os
import sqlite3
import tempfile
from pathlib import Path
from urllib.parse import parse_qs
import httpx
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi.testclient import TestClient


@pytest.fixture
def app_fixture(monkeypatch, tmp_path):
    root = os.environ.get('BM_PROD_SNAPSHOT')
    if not root:
        pytest.skip('BM_PROD_SNAPSHOT not supplied')
    monkeypatch.setenv('JWT_SECRET', 'synthetic-only-jwt-secret-0123456789-abcdefgh')
    monkeypatch.setenv('ADMIN_PASS', 'synthetic-only-admin-secret-0123456789-abcdefgh')
    monkeypatch.setenv('CORE_DB_PATH', str(tmp_path / 'core.db'))
    monkeypatch.setenv('NAVIDROME_DB_PATH', str(tmp_path / 'nav.db'))
    for key in ('REFRESH_DB_PATH','QUEUE_DB_PATH','SOUNDCLOUD_QUEUE_DB_PATH'):
        monkeypatch.setenv(key, str(tmp_path / (key.lower()+'.db')))
    monkeypatch.setenv('SOUNDCLOUD_ENABLED','0')
    static = tmp_path / 'static'; static.mkdir(); monkeypatch.setenv('STATIC_DIR',str(static))
    nav = tmp_path / 'nav.db'
    key=hashlib.sha256(b'just for obfuscation').digest()
    def encrypt(pw,nonce): return base64.b64encode(nonce+AESGCM(key).encrypt(nonce,pw.encode(),None)).decode()
    with sqlite3.connect(nav) as db:
        db.executescript('''CREATE TABLE user(id TEXT PRIMARY KEY, user_name TEXT, password TEXT, is_admin INTEGER, email TEXT);
          CREATE TABLE user_library(user_id TEXT, library_id INTEGER);
          CREATE TABLE media_file(id TEXT PRIMARY KEY, album_id TEXT, missing INTEGER, library_id INTEGER);
          INSERT INTO user_library VALUES ('a',1),('b',2);
          INSERT INTO media_file VALUES ('private-song','album',0,1);''')
        db.executemany('INSERT INTO user VALUES (?,?,?,0,?)', [('a','alice',encrypt('synthetic-a',b'1'*12),'alice@example.invalid'),('b','bob',encrypt('synthetic-b',b'2'*12),'bob@example.invalid')])
    state={'mode':'ok','calls':[],'change':None}
    def subsonic(request):
        assert request.url.host=='music.cyberspeeze.online' and request.url.path=='/rest/getSong.view'
        assert request.method=='POST' and not request.url.query
        data=parse_qs(request.content.decode()); state['calls'].append(data)
        assert 'p' not in data and {'u','t','s','id'} <= data.keys()
        if state['change']: state.pop('change')()
        if state['mode']=='network': raise httpx.ConnectError('synthetic-private-exception')
        return httpx.Response(200,json={'subsonic-response':{'status':'ok','song':{'id':data['id'][0], 'title':'synthetic-private-title'}}})
    import app.share_access as access
    original=access.SubsonicAuthorizer
    monkeypatch.setattr(access,'SubsonicAuthorizer',lambda path: original(path,transport=httpx.MockTransport(subsonic)))
    import app.main as main
    import app.database as database
    import app.auth as auth
    assert Path(main.__file__).resolve().is_relative_to(Path(root).resolve())
    headers=lambda uid,name:{'authorization':'Bearer '+auth.create_session_token(uid,'fixture@example.invalid',name,False)}
    # Context invokes the real production startup and clean shutdown. All DBs are synthetic.
    with TestClient(main.app) as client:
        yield client,headers('a','alice'),headers('b','bob'),headers,nav,state,tmp_path


def test_actual_core_jwt_and_routes_enforce_per_user_access(app_fixture):
    client,a,b,headers,nav,state,tmp=app_fixture
    assert client.get('/api/health').status_code == 200
    assert client.post('/api/share/recordings',json={'kind':'song','id':'private-song'}).status_code==401
    created=client.post('/api/share/recordings',headers=a,json={'kind':'song','id':'private-song'})
    assert created.status_code==200
    rid=created.json()['recording_id']
    token=a['authorization'].split(' ',1)[1]
    assert client.get('/api/share/recordings/'+rid,params={'token':token}).status_code==401
    assert client.get('/api/share/recordings/'+rid,headers=a).json()=={'song_id':'private-song'}
    for r in (client.post('/api/share/recordings',headers=b,json={'kind':'song','id':'private-song'}),client.get('/api/share/recordings/'+rid,headers=b)):
        assert r.status_code==404
        assert all(secret not in r.text for secret in ['private-song','synthetic-private-title','synthetic-a','synthetic-b'])
    # Signed but user_name inconsistent with the real account must fail.
    assert client.get('/api/share/recordings/'+rid,headers=headers('a','bob')).status_code==404
    state['mode']='network'
    r=client.get('/api/share/recordings/'+rid,headers=a)
    assert r.status_code==503 and 'private' not in r.text
    state['mode']='ok'
    def revoke():
        with sqlite3.connect(nav) as db: db.execute("DELETE FROM user_library WHERE user_id='a'")
    state['change']=revoke
    r=client.get('/api/share/recordings/'+rid,headers=a)
    assert r.status_code==404 and 'private-song' not in r.text
    with sqlite3.connect(tmp/'core.db') as db:
        assert db.execute('select count(*) from share_recordings').fetchone()[0]==1
        assert db.execute("select count(*) from sqlite_master where type='table' and name='track_moment_favorites'").fetchone()[0]==1
