"""Run separately against a disposable patched production source copy, never live."""
import asyncio
import contextvars
import tempfile
import sys
from types import SimpleNamespace
from unittest.mock import patch
from app import tracklist_reports as tr


async def resolve(**kwargs):
    assert kwargs['song_id'] == 'fixture'
    assert kwargs['artist'] == 'Amber Broos B2B Space 92'
    assert main.TRACKLIST_MAPPING_OVERRIDE.get()
    return dict(found=True, tracks=[{'cue_seconds': i*60} for i in range(10)],
                url='https://invalid.example/list', source='fixture', set79={'status':'skipped'})


main = SimpleNamespace(resolve_tracklist=lambda **kwargs: {}, auto_resolve_tracklist=resolve,
                       TRACKLIST_MAPPING_OVERRIDE=contextvars.ContextVar('scratch', default=None))
report = tr.new_report('fixture', dict(song_id='fixture', artist='Amber Broos B2B Space 92'))
with tempfile.TemporaryDirectory() as work, patch.object(tr, 'REPORT_DIR', work), patch.dict(sys.modules, {
    'app.tracklist_discovery': SimpleNamespace(extract_youtube_id=None),
    'app.youtube_description_source': SimpleNamespace(get_youtube_description_tracklist=None),
    'app.navidrome_source': None, 'app.tracklist_matching': None,
}), patch('sqlite3.connect', side_effect=RuntimeError('no live database')):
    asyncio.run(tr.investigate(report, main, apply_candidate=False))
    assert report['status'] == 'candidate', report['status']
    assert report['candidate']['tracks'] == 10 and 'applied' not in report
    print('PASS: better fixture retained as candidate, no mapping write')
