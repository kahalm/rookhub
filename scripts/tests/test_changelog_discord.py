#!/usr/bin/env python3
"""Changelog → Discord: jeder Eintrag wird erkannt, egal wie er umbrochen und in welchen Anführungszeichen er steht.

Anlass: seit 1.150.1 stehen Einträge mehrzeilig in '…' statt einzeilig in "…" — das Skript fand sie nicht, meldete
„nichts zu posten“ und blieb grün; fünf Versionen blieben unangekündigt.
"""
import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / '.github' / 'scripts'))
import changelog_discord as cd  # noqa: E402

OLD = '''export const CHANGELOG = [
  { version: "1.0.0", date: "2026-01-01", changes: [
    { en: "Say \\"hi\\" – it's old.", de: "Alt." },
  ] },
];'''
NEW = OLD.replace('[\n', '''[
  {
    version: '1.0.1', date: '2026-01-02', changes: [
      {
        en: 'It\\'s new: “Next” and "quoted".',
        de: 'Neu.',
      },
    ],
  },
''', 1)


class ChangelogDiscordTests(unittest.TestCase):
    def test_both_formats_are_parsed(self):
        self.assertEqual(cd.parse_entries(NEW), {
            '1.0.1': ('2026-01-02', ['It\'s new: “Next” and "quoted".']),
            '1.0.0': ('2026-01-01', ['Say "hi" – it\'s old.']),
        })

    def test_only_new_versions_are_posted(self):
        self.assertEqual(cd.added_versions(OLD, NEW), ['1.0.1'])
        self.assertEqual(cd.added_versions(NEW, NEW.replace('Neu.', 'Nachgebessert.')), [])

    def test_real_file_is_read_completely(self):
        text = (ROOT / cd.CHANGELOG).read_text(encoding='utf-8')
        self.assertEqual(len(cd._ENTRY_RE.findall(text)), len(cd._VERSION_LINE_RE.findall(text)))
        self.assertEqual([v for v, (_, texts) in cd.parse_entries(text).items() if not texts], [])

    def test_unknown_format_fails_loudly(self):
        with tempfile.NamedTemporaryFile('w', suffix='.ts', encoding='utf-8') as f:
            f.write(NEW.replace("date: '2026-01-02'", "released: '2026-01-02'"))
            f.flush()
            with mock.patch.object(cd, 'CHANGELOG', f.name), mock.patch.dict(os.environ, {'WEBHOOK': 'https://x.invalid'}), \
                    mock.patch.object(cd, '_post') as post, contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(cd.main(), 1)
                post.assert_not_called()


if __name__ == '__main__':
    unittest.main()
