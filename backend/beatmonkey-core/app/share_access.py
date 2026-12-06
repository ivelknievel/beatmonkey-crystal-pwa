"""Server-side share authorization without any Navidrome password.

Navidrome 0.61.2 (revision aa84e645) has no per-user API keys or other
revocable per-user tokens: the only ``ApiKey`` in its configuration belongs to
Last.fm, and Subsonic authentication always derives from the user's password or
from a JWT signed with Navidrome's own secret. Core therefore does not call
Subsonic on the user's behalf at all.

Instead this module applies the exact access rule Navidrome itself uses for
``getSong``: ``server/subsonic/browsing.go`` ``GetSong`` loads the media file
through the repository, and ``persistence/sql_base_repository.go``
``applyLibraryFilter`` admits it when the user is an admin or when
``media_file.library_id`` is one of the user's ``user_library`` rows. Missing
files are rejected as well, which is stricter than Navidrome.

Only the columns ``user.id``, ``user.user_name``, ``user.is_admin``,
``user_library.user_id``/``library_id`` and ``media_file.id``/``library_id``/
``missing`` are read, over a read-only connection. The password column is never
selected. Every request reads the current database state, so deleting a user,
renaming it or removing a library takes effect immediately. If the schema no
longer has the expected columns (for example after a Navidrome upgrade) the
check fails closed with 503 instead of guessing.
"""
import sqlite3
from contextlib import closing
from urllib.parse import quote

from fastapi import HTTPException

REQUIRED_COLUMNS = {
    'user': frozenset({'id', 'user_name', 'is_admin'}),
    'user_library': frozenset({'user_id', 'library_id'}),
    'media_file': frozenset({'id', 'library_id', 'missing'}),
}

_ACCESS_SQL = '''
SELECT u.id
  FROM user AS u
  JOIN media_file AS m ON m.id = ? AND COALESCE(m.missing, 0) = 0
 WHERE u.id = ? AND u.user_name = ?
   AND (u.is_admin = 1
        OR m.library_id IN (SELECT ul.library_id FROM user_library AS ul WHERE ul.user_id = u.id))
'''


def _unavailable() -> HTTPException:
    return HTTPException(503, 'Authorization service unavailable')


def _denied() -> HTTPException:
    return HTTPException(404, 'Recording not found')


class NavidromeLibraryAuthorizer:
    """Mirror of Navidrome's library ACL; never touches credentials."""

    def __init__(self, nav_db_path: str):
        self.nav_db_path = nav_db_path

    def _connect(self) -> sqlite3.Connection:
        # mode=ro: no creation, no writes, no journal changes.
        return sqlite3.connect('file:' + quote(self.nav_db_path, safe='/') + '?mode=ro', uri=True, timeout=5)

    @staticmethod
    def _schema_ok(db: sqlite3.Connection) -> bool:
        for table, wanted in REQUIRED_COLUMNS.items():
            have = {row[1] for row in db.execute(f'PRAGMA table_info("{table}")')}
            if not wanted <= have:
                return False
        return True

    def has_access(self, claims: dict, song_id: str) -> bool:
        uid = claims.get('user_id')
        name = claims.get('user_name')
        if not isinstance(uid, str) or not uid or claims.get('sub') != uid:
            return False
        if not isinstance(name, str) or not name or not isinstance(song_id, str) or not song_id:
            return False
        try:
            with closing(self._connect()) as db:
                if not self._schema_ok(db):
                    raise _unavailable()
                rows = db.execute(_ACCESS_SQL, (song_id, uid, name)).fetchall()
        except sqlite3.Error as exc:
            raise _unavailable() from exc
        return len(rows) == 1

    async def authorize(self, claims: dict, song_id: str) -> None:
        if not self.has_access(claims, song_id):
            raise _denied()
