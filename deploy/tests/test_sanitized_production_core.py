"""Run against sanitized current production source, never real data/network.

Requires BM_PROD_SNAPSHOT pointing at the patched source copy, and pytest
executed in a fresh process with that copy on PYTHONPATH. Fixtures use fake
users and keys. Stored Navidrome passwords are deliberately NOT decryptable and
any outbound HTTP call fails the test: share authorization must work from the
library ACL alone.
"""
import os
import sqlite3
import tempfile
from pathlib import Path
import httpx
import pytest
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
    with sqlite3.connect(nav) as db:
        db.executescript("""CREATE TABLE user(id TEXT PRIMARY KEY, user_name TEXT, password TEXT, is_admin INTEGER, email TEXT);
          CREATE TABLE user_library(user_id TEXT, library_id INTEGER);
          CREATE TABLE media_file(id TEXT PRIMARY KEY, album_id TEXT, missing INTEGER, library_id INTEGER);
          INSERT INTO user_library VALUES ('a',1),('b',2);
          INSERT INTO media_file VALUES ('private-song','album',0,1);""")
        db.executemany('INSERT INTO user VALUES (?,?,?,0,?)', [('a','alice','not-a-ciphertext','alice@example.invalid'),('b','bob','not-a-ciphertext','bob@example.invalid')])
    state={}
    def no_network(*a, **k): raise AssertionError('share authorization must not use the network')
    import app.share_access as access
    assert not hasattr(access, 'SubsonicAuthorizer')
    import app.main as main
    import app.database as database
    import app.auth as auth
    assert Path(main.__file__).resolve().is_relative_to(Path(root).resolve())
    headers=lambda uid,name:{'authorization':'Bearer '+auth.create_session_token(uid,'fixture@example.invalid',name,False)}
    # Context invokes the real production startup and clean shutdown. All DBs are synthetic.
    with TestClient(main.app) as client:
        # After real startup: any outbound HTTP request from here on fails the test.
        monkeypatch.setattr(httpx.AsyncClient, 'send', no_network)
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
    # Revocation takes effect on the next request.
    with sqlite3.connect(nav) as db: db.execute("DELETE FROM user_library WHERE user_id='a'")
    r=client.get('/api/share/recordings/'+rid,headers=a)
    assert r.status_code==404 and 'private-song' not in r.text
    # Schema drift (e.g. a Navidrome upgrade) fails closed.
    with sqlite3.connect(nav) as db: db.execute('ALTER TABLE user_library RENAME TO ul_v2')
    r=client.get('/api/share/recordings/'+rid,headers=a)
    assert r.status_code==503 and 'private-song' not in r.text
    with sqlite3.connect(tmp/'core.db') as db:
        assert db.execute('select count(*) from share_recordings').fetchone()[0]==1
        assert db.execute("select count(*) from sqlite_master where type='table' and name='track_moment_favorites'").fetchone()[0]==1
