import { localStore, readRaw, writeRaw } from '../../core/local-json-store';

/**
 * Reihenfolge der Linien im Repertoire-Trainer (0.996.0) — je Nutzer UND Repertoire einstellbar, am Server gespeichert
 * (`GET …/training/config` → `lineOrder`, `PUT …/training/line-order`), damit sie über Geräte hinweg gilt.
 *
 * <p><b>Handgespiegelt</b>: dieselbe Liste steht im Backend als `RepertoireLineOrders.All`
 * (`Services/Repertoires/RepertoireLineOrders.cs`). Beide Seiten nageln sie mit LITERALEN Werten fest
 * (`repertoire-line-order.spec.ts` ↔ `RepertoireTrainingServiceTests.LineOrders_MatchTheFrontendMirror`).
 * Die Reihenfolge HIER ist die Anzeige-Reihenfolge der Auswahl.</p>
 */
export const LINE_ORDERS = ['leastTrained', 'mostTrained', 'random', 'repertoire', 'frequency', 'opponent'] as const;

/**
 * `leastTrained` — wenig trainierte zuerst: kürzeste Wiederkehr bei richtiger Lösung zuerst (Stufe 0 vor 1 vor 2 …);
 * `mostTrained` — die Umkehrung; `random` — gemischt; `repertoire` — wie im PGN; `frequency` — „Häufigste zuerst"
 * (Lichess-Explorer, der frühere Geräte-Schalter); `opponent` — „Nach dem Gegner" (0.999.3): was der gespeicherte
 * Gegner eines „Prep: …"-Repertoires am wahrscheinlichsten spielt, zuerst. Nur mit gespeichertem Gegner wählbar
 * ({@link availableLineOrders}) — der Server lehnt den Wert sonst ab.
 */
export type LineOrder = typeof LINE_ORDERS[number];

/** Gilt, solange für das Repertoire nichts gewählt ist (und der alte Geräte-Schalter aus ist). */
export const DEFAULT_LINE_ORDER: LineOrder = 'leastTrained';

/** Ein Wert vom Server bzw. aus der Offline-Kopie; alles außerhalb der Liste (auch fehlend) → `null`. */
export function parseLineOrder(value: unknown): LineOrder | null {
  return typeof value === 'string' && (LINE_ORDERS as readonly string[]).includes(value) ? value as LineOrder : null;
}

/** Die Reihenfolgen, die für ein Repertoire zur Wahl stehen: `opponent` nur mit gespeichertem Gegner. */
export function availableLineOrders(hasOpponent: boolean): LineOrder[] {
  return LINE_ORDERS.filter(o => o !== 'opponent' || hasOpponent);
}

/**
 * Die geltende Reihenfolge: der gespeicherte Wert; ohne einen (nichts gewählt, unbekannt) `frequency`, wenn der alte
 * Geräte-Schalter „Häufigste zuerst" an ist — niemand verliert seine bisherige Reihenfolge —, sonst die Vorgabe.
 *
 * <p>`hasOpponent` = das Repertoire wird gegen seinen GESPEICHERTEN Gegner trainiert: nur dann gilt ein gewähltes
 * `opponent` (ohne Gegner fällt es auf die Vorgabe), und der alte Schalter zählt dort nicht — er hatte in der
 * Gegner-Sitzung nie Wirkung (dort reihte der Gegner) und soll sie nicht nachträglich bekommen.</p>
 */
export function effectiveLineOrder(stored: unknown, legacyFrequencyOn: boolean, hasOpponent = false): LineOrder {
  const chosen = parseLineOrder(stored);
  if (chosen === 'opponent') return hasOpponent ? chosen : DEFAULT_LINE_ORDER;
  return chosen ?? (legacyFrequencyOn && !hasOpponent ? 'frequency' : DEFAULT_LINE_ORDER);
}

/** Der frühere Geräte-Schalter „Häufigste zuerst" (bis 0.995.0). Wird nur noch GELESEN: gewählt wird je Repertoire. */
const LEGACY_FREQ_ORDER_KEY = 'rookhub_rep_train_freq_order';

export function readLegacyFrequencyOrder(): boolean {
  return readRaw(localStore(), LEGACY_FREQ_ORDER_KEY) === '1';
}

/** Was beim Abfragen zwischen gleich weit trainierten (bzw. gleich häufigen) Linien entscheidet. Gilt für alle Repertoires und
 *  wandert mit dem Konto (`ui-prefs-sync`). */
export type LineTies = 'random' | 'repertoire';
export const LINE_TIES_KEY = 'rookhub_rep_train_ties';

/** Vorgabe: gemischt. */
export function readLineTies(): LineTies { return readRaw(localStore(), LINE_TIES_KEY) === 'repertoire' ? 'repertoire' : 'random'; }
export function saveLineTies(ties: LineTies): void { writeRaw(localStore(), LINE_TIES_KEY, ties); }

/** Reihenfolge beim Lernen: dieselbe Einstellung wie beim Abfragen (Vorgabe) oder immer wie im Repertoire. Gilt wie {@link LineTies}. */
export type LearnOrder = 'same' | 'repertoire';
export const LEARN_ORDER_KEY = 'rookhub_rep_train_learn_order';

export function readLearnOrder(): LearnOrder { return readRaw(localStore(), LEARN_ORDER_KEY) === 'repertoire' ? 'repertoire' : 'same'; }
export function saveLearnOrder(order: LearnOrder): void { writeRaw(localStore(), LEARN_ORDER_KEY, order); }

/** Was eine fällige Linie abfragt: alle ihre Züge (Vorgabe) oder nur die fälligen Stellungen, der Weg dorthin wird vorgespielt. Gilt wie
 *  {@link LineTies}. */
export type AskScope = 'line' | 'position';
export const ASK_SCOPE_KEY = 'rookhub_rep_train_ask';

export function readAskScope(): AskScope { return readRaw(localStore(), ASK_SCOPE_KEY) === 'position' ? 'position' : 'line'; }
export function saveAskScope(scope: AskScope): void { writeRaw(localStore(), ASK_SCOPE_KEY, scope); }

/** Kann bei dieser Reihenfolge ein Gleichstand offen bleiben? Gegen den gespeicherten Gegner entscheidet meist seine Reihenfolge. */
export function hasOpenTies(order: LineOrder, hasOpponent: boolean): boolean {
  return order === 'frequency' || ((order === 'leastTrained' || order === 'mostTrained') && !hasOpponent);
}

/** i18n-Schlüssel des Namens einer Reihenfolge („Wenig trainierte zuerst" …). */
export function lineOrderLabelKey(order: LineOrder): string {
  return 'repertoire.trainOrder.option.' + order;
}

/** i18n-Schlüssel des Erklärsatzes einer Reihenfolge. */
export function lineOrderHintKey(order: LineOrder): string {
  return 'repertoire.trainOrder.hint.' + order;
}
