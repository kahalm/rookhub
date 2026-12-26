/**
 * Partieergebnis zur Anzeige (DESIGN 5.13): „1–0“, „0–1“, „½–½“ mit Halbgeviertstrich; offen („*“) oder leer = leer. Anderes
 * bleibt, wie es kam. Nur Anzeige — PGN-Daten und Formularwerte behalten „1/2-1/2“.
 */
export function formatResult(result: string | null | undefined): string {
  const r = (result ?? '').trim();
  switch (r) {
    case '*': return '';
    case '1-0': return '1–0';
    case '0-1': return '0–1';
    case '1/2-1/2': case '½-½': return '½–½';
    default: return r;
  }
}
