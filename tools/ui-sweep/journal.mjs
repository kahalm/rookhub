// Laufprotokoll des Sweeps: jede fertige Aufnahme steht sofort als Zeile in <lauf>/shots.jsonl. Der Bericht
// (report.json) entsteht erst am Ende; bricht ein Lauf vorher ab (Speichermangel, Absturz des Rechners), nimmt
// `--resume <lauf>` die schon fertigen Aufnahmen samt ihren Befunden aus dem Protokoll und macht nur den Rest.

import fs from 'node:fs';
import path from 'node:path';

export const JOURNAL = 'shots.jsonl';

// Eine Aufnahme = Seite (Katalog-Id samt Zustand) × Konto × Breite × Design × Sprache.
export const shotKey = s => [s.id, s.auth, s.viewport, s.theme, s.lang ?? ''].join('|');

// Beim Abbruch kann die letzte Zeile halb geschrieben sein: vor dem Weiterschreiben abschließen, sonst hängt die
// nächste Zeile an der halben und beide sind verloren.
export function sealLines(file) {
  if (!fs.existsSync(file)) return;
  const size = fs.statSync(file).size;
  if (!size) return;
  const fd = fs.openSync(file, 'r');
  const last = Buffer.alloc(1);
  fs.readSync(fd, last, 0, 1, size - 1);
  fs.closeSync(fd);
  if (last[0] !== 10) fs.appendFileSync(file, '\n');
}

export function appendShot(runDir, record) {
  fs.appendFileSync(path.join(runDir, JOURNAL), JSON.stringify(record) + '\n');
}

// Liest das Protokoll. Übergangen werden: eine beim Abbruch halb geschriebene Zeile, Aufnahmen mit Fehler (die werden
// neu versucht) und Aufnahmen, deren Bild fehlt. Steht eine Aufnahme mehrfach drin, gilt die letzte Zeile.
export function loadJournal(runDir) {
  const file = path.join(runDir, JOURNAL);
  if (!fs.existsSync(file)) return [];
  const byKey = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (!rec || rec.error || !rec.file || !fs.existsSync(path.join(runDir, rec.file))) { byKey.delete(shotKey(rec ?? {})); continue; }
    byKey.set(shotKey(rec), rec);
  }
  return [...byKey.values()];
}

// Teilt den Katalog dieses Aufrufs: `kept` = fertige Aufnahmen, die noch im Katalog stehen (eine inzwischen entfernte
// Seite fällt weg), `todo` = was noch aufzunehmen ist.
export function resumeState(jobs, journal) {
  const wanted = new Set(jobs.map(shotKey));
  const kept = journal.filter(r => wanted.has(shotKey(r)));
  const have = new Set(kept.map(shotKey));
  return { kept, todo: jobs.filter(j => !have.has(shotKey(j))) };
}
