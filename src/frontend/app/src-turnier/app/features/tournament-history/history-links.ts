/**
 * Links aus dem Turnierverlauf nach draussen: FIDE-Profil des Spielers und die Spielerkarte auf
 * chess-results.
 *
 * <p><b>Die Spielerkarte</b> (`art=9&snr=<Startnummer>`) ist dieselbe Seite, die der Crawler fuer
 * Punkte und Performance liest (`CrawlerService.FetchPlayerCardAsync`). Dort rechnet chess-results
 * die Elo-Aenderung Partie fuer Partie vor — auch bei einem laufenden Turnier, also die
 * „Elo-Vorausschau". Ohne Startnummer gibt es keinen Weg zur Karte; dann bleibt die Turnierseite.</p>
 *
 * <p>`lan=0` (Deutsch) wie die uebrigen chess-results-Links der Turnierseite.</p>
 */

/** Nur Ziffern gelten als Kennung — „0" ist bei chess-results „keine Nummer". */
function cleanId(id: string | null | undefined): string | null {
  const text = (id ?? '').trim();
  return /^\d+$/.test(text) && !/^0+$/.test(text) ? text : null;
}

/** FIDE-Profil (`ratings.fide.com/profile/<Kennung>`) — `null` ohne gueltige Kennung. */
export function fideProfileUrl(fideId: string | null | undefined): string | null {
  const id = cleanId(fideId);
  return id === null ? null : `https://ratings.fide.com/profile/${id}`;
}

/**
 * Die Spielerkarte mit der Elo-Berechnung; ohne Startnummer die Turnierseite selbst. `null` nur
 * ohne gueltige Turnierkennung.
 */
export function chessResultsCardUrl(
  tournamentId: string | null | undefined, startNumber: number | null | undefined,
): string | null {
  const tnr = cleanId(tournamentId);
  if (tnr === null) return null;
  const base = `https://chess-results.com/tnr${tnr}.aspx?lan=0`;
  return startNumber != null && Number.isInteger(startNumber) && startNumber > 0
    ? `${base}&art=9&snr=${startNumber}`
    : base;
}

/**
 * Nationale Elo-Vorschau des OeSB auf chess-results (`oesbelovorschau.aspx`): die Elozahl der
 * NAECHSTEN OeSB-Liste, vorausberechnet aus allen bisher gemeldeten Partien.
 *
 * <p>Parameter (am 05.12.2026 an der Seite selbst geprueft):</p>
 * <ul>
 *   <li>`key1` — OeSB-Personennummer (auf chess-results „Pnr“, in oesterreichischen Turnieren die
 *     Ident-Nummer).</li>
 *   <li>`key6` — Stichtag der Liste (`JJJJMMTT`). Bewusst WEGGELASSEN: ohne ihn nimmt die Seite
 *     von selbst die gerade vorausberechnete naechste Liste (Stand 12/2026: 01.01.2027). Die
 *     OeSB-Listen erscheinen vierteljaehrlich (1.1./1.4./1.7./1.10.); ein selbst errechneter Tag
 *     liefe am Wechsel (Liste veroeffentlicht, Vorschau springt weiter) ins Leere.</li>
 *   <li>`vorschau=J` — Vorschau statt veroeffentlichter Liste; `elovar=0` — Turnierschach
 *     (`1` waere Schnellschach).</li>
 *   <li>`lan` — Sprache des Seitenrahmens: `0` Deutsch, `1` Englisch (die Tabelle selbst bleibt
 *     deutsch). Deutsch fuer eine deutsche Oberflaeche, sonst Englisch.</li>
 * </ul>
 *
 * <p>`null` ohne gueltige Personennummer — dann gibt es keinen Link.</p>
 */
export function oesbEloPreviewUrl(oesbId: string | null | undefined, lang: string | null | undefined): string | null {
  const id = cleanId(oesbId);
  if (id === null) return null;
  const lan = (lang ?? '').toLowerCase().startsWith('de') ? 0 : 1;
  return `https://chess-results.com/oesbelovorschau.aspx?lan=${lan}&elovar=0&key1=${id}&vorschau=J`;
}
