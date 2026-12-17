"""Disposable integration check. Local Navidrome image only, generated audio, no production mounts."""

import tempfile, subprocess, sqlite3, json, os
from pathlib import Path
from app.artist_reports import Queue, Report, digest
from app.artist_worker import analyse

image = subprocess.check_output(
    ["docker", "inspect", "navidrome", "--format", "{{.Image}}"], text=True
).strip()
name = "Amber Broos B2B Space 92"
with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    music = root / "music"
    data = root / "data"
    music.mkdir()
    data.mkdir()
    path = music / "sample.mp3"
    db = data / "navidrome.db"
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=220:duration=6",
            "-metadata",
            "title=" + name + " @ Tomorrowland Thailand 2026",
            "-metadata",
            "artist=Unknown",
            "-metadata",
            "album_artist=Unknown",
            "-metadata",
            "album=Fixture",
            str(path),
        ],
        check=True,
    )
    original = digest(path)

    def scan(init=False):
        args = [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--cpus=1",
            "--memory=512m",
            "-v",
            f"{music}:/music:ro",
            "-v",
            f"{data}:/data",
        ]
        args += (
            ["--entrypoint", "/bin/sh", image, "-c", "timeout -s TERM 5 /app/navidrome"]
            if init
            else [image, "scan", "-f"]
        )
        result = subprocess.run(args, capture_output=True, timeout=40)
        assert result.returncode == 0 or (
            init and result.returncode in (124, 143)
        ), result.stderr[-300:]

    scan(True)
    with sqlite3.connect(db) as c:
        song, album = c.execute("select id,album_id from media_file").fetchone()
        c.execute(
            "insert into user(id,user_name,is_admin,created_at,updated_at) values('owner','fixture',1,current_timestamp,current_timestamp)"
        )
        c.execute("insert into user_library values('owner',1)")
        c.execute(
            "insert into annotation(user_id,item_id,item_type,play_count,rating,starred) values('owner',?,'media_file',17,5,1)",
            (song,),
        )
        c.execute(
            "insert into playqueue(id,user_id,current,items,position) values('q','owner',0,?,1234)",
            (song,),
        )
    c.close()
    q = Queue(root / "jobs", db, music, 1)
    q.submit("owner", Report(song_id=song, kind="missing"))
    model = (
        analyse if os.getenv("ARTIST_REAL_AI") == "1" else lambda _: dict(artist=name)
    )

    def step():
        q.step(q.rows()[0], model, lambda text, buttons: 1, scan, lambda row: "fixture")

    step()
    step()
    job = q.rows()[0]
    print(
        "image",
        image,
        "model",
        os.getenv("ARTIST_MODEL", "fixture"),
        "evidence",
        job["evidence"],
        flush=True,
    )
    assert job["artist"] == name and digest(path) == original
    assert q.decide(
        {
            "callback_query": {
                "from": {"id": 7},
                "message": {"chat": {"type": "private", "id": 7}, "message_id": 1},
                "data": "approve:" + job["nonce"],
            }
        },
        7,
    )
    step()
    step()
    step()
    with sqlite3.connect(db) as c:
        rows = c.execute("select id,album_id,artist,missing from media_file").fetchall()
        print("index", rows, "original IDs", song, album)
        assert rows == [(song, album, name, 0)]
        print(
            "annotations",
            c.execute(
                "select item_type,item_id,play_count,rating,starred from annotation"
            ).fetchall(),
        )
        assert c.execute(
            "select item_id,play_count,rating,starred from annotation where user_id='owner' and item_id=?",
            (song,),
        ).fetchall() == [(song, 17, 5, 1)]
        assert c.execute("select items,position from playqueue").fetchall() == [
            (song, 1234)
        ]
    assert digest(next((root / "artist-backups").glob("*.mp3"))) == original
    assert q.rows()[0]["state"] == "research"
    print(
        "PASS same recording, album, play count, star, rating, queue, resume position and backup"
    )
