import { Api } from 'chessground/api';

/** Genau die Ereignisse, mit denen chessground Auswählen, Ziehen und Rechtsklick-Zeichnen beginnt (events.js bindBoard). */
const START_EVENTS = ['mousedown', 'touchstart'] as const;

/**
 * chessground misst das Brett nur einmal (`state.dom.bounds` ist ein Memo über `getBoundingClientRect()`) und vergisst
 * das Maß nur bei Fenster-Scroll/-Größe oder `redrawAll()`. Rutscht das Brett, ohne seine Größe zu ändern — oben
 * erscheint ein Banner („Update wird eingespielt“, Verbindungshinweis), die Partie-Kopfzeile bekommt ihre Unterzeile —,
 * meldet kein ResizeObserver etwas, und jeder Klick landet um die Verschiebung daneben: man musste gut ein Feld ÜBER
 * der Figur klicken (Analyse ohne Engine, 2026-12-01). Darum das Maß vor JEDER Berührung frisch messen lassen.
 *
 * Der Lauscher sitzt in der Capture-Phase auf dem Element, das an `Chessground()` ging (Vorfahre von `cg-board`), und
 * läuft damit sicher vor chessgrounds eigenem `mousedown`/`touchstart`. Zug, Ziehen und Pfeil-Zeichnen messen danach
 * neu; das Memo füllt sich beim ersten Zugriff wieder und hält für den Rest der Geste. Gibt die Abmelde-Funktion zurück.
 */
export function refreshBoundsOnPointerDown(host: HTMLElement, ground: () => Api | undefined): () => void {
  const clear = (): void => { ground()?.state.dom?.bounds?.clear?.(); };
  for (const ev of START_EVENTS) host.addEventListener(ev, clear, { capture: true, passive: true });
  return () => { for (const ev of START_EVENTS) host.removeEventListener(ev, clear, { capture: true }); };
}
