import { numberedMove } from '../../shared/chess/move-number';

/**
 * Angezeigter Titel einer Partie-Analyse (v1-rk-analysis-pgn-placeholder-title): PGN-Platzhalter für fehlende Namen
 * („?", „??", „-") werden nicht zum Titel „? – ?" zusammengeklebt. Fehlen beide Namen (oder der ganze Titel), steht
 * „Ohne Titel" da; fehlt einer, „ohne Name" an seiner Stelle. Ein Knoten-Zusatz („ (50k nodes)") bleibt erhalten.
 * Bestandsdaten vor der API-Korrektur tragen die Platzhalter noch im gespeicherten Titel — deshalb hier.
 */
export interface AnalysisTitleTexts {
  /** „Ohne Titel" */
  untitled: string;
  /** „ohne Name" */
  noName: string;
}

const PLACEHOLDER = /^(\?+|-)$/;
const NAMES = /^(.*?) – (.*?)( \([^()]+ nodes\))?$/;

export function analysisTitle(title: string | null | undefined, texts: AnalysisTitleTexts): string {
  const t = (title ?? '').trim();
  if (!t || PLACEHOLDER.test(t)) return texts.untitled;
  const m = NAMES.exec(t);
  if (!m) return t;
  const white = m[1].trim(), black = m[2].trim(), suffix = m[3] ?? '';
  const wMissing = !white || PLACEHOLDER.test(white), bMissing = !black || PLACEHOLDER.test(black);
  if (wMissing && bMissing) return texts.untitled + suffix;
  if (!wMissing && !bMissing) return t;
  return `${wMissing ? texts.noName : white} – ${bMissing ? texts.noName : black}${suffix}`;
}

/** Zug-Zusatz am Titel eines Analyse-Auftrags: „… · 15s Ne5" (Partie-Analyse) oder „… · 17...Nf8 / e5" (Fehler-Vergleich). */
const JOB_MOVE = /^(.* · )(\d+)(w|s|\.\.\.|\.) ?(\S+(?: \/ \S+)?)$/;

/**
 * Titel eines Analyse-Auftrags zum Anzeigen, geteilt in den festen Teil und die Züge (DESIGN 5.14): gespeichert sind sie
 * englisch, `moves` läuft in der Vorlage durch `san:'text'`. Ein frei getippter Titel bleibt unverändert in `head`.
 */
export function jobTitleParts(title: string): { head: string; moves: string } {
  const m = JOB_MOVE.exec(title);
  if (!m) return { head: title, moves: '' };
  return { head: m[1], moves: numberedMove(m[2], m[3] === 'w' || m[3] === '.', m[4]) };
}

/** Titel eines geladenen PGN für den Verlauf: „Weiß – Schwarz" aus den Kopfdaten (ohne „?"), sonst einer der Namen
 *  oder das Turnier; null, wenn nichts da ist. */
export function pgnTitle(h: Record<string, string>): string | null {
  const white = h['White'] && h['White'] !== '?' ? h['White'] : null;
  const black = h['Black'] && h['Black'] !== '?' ? h['Black'] : null;
  if (white && black) return `${white} – ${black}`;
  return white ?? black ?? (h['Event'] && h['Event'] !== '?' ? h['Event'] : null);
}

/**
 * Kopf des Analysebretts (Wunsch 2026-11-28: „wenn der Titel der Partie bekannt ist, oben statt nur ‚Analyse'"): aus den
 * PGN-Kopfzeilen der geladenen Partie bzw. dem Titel eines Verlauf-Eintrags. `title` = ausdrücklicher Titel (Kapitel,
 * `Title`), sonst stehen die Namen einzeln da (null = Platzhalter/fehlt). Ohne Titel und ohne beide Namen: null —
 * dann bleibt oben „Analyse".
 */
export interface AnalysisHeading {
  title: string | null;
  white: string | null;
  black: string | null;
  /** „1–0", „0–1", „½–½" (offene Partie „*": null) */
  result: string | null;
  event: string | null;
  round: string | null;
  year: string | null;
}

const RESULTS: Record<string, string> = { '1-0': '1–0', '0-1': '0–1', '1/2-1/2': '½–½' };

function clean(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t && !PLACEHOLDER.test(t) ? t : null;
}

/** @param explicitTitle Titel eines Verlauf-Eintrags („Weiß – Schwarz" oder frei) — wird bei „A – B" in Namen zerlegt. */
export function analysisHeading(headers: Record<string, string> | null | undefined, explicitTitle?: string | null): AnalysisHeading | null {
  const h = headers ?? {};
  let title = clean(h['ChapterName']) ?? clean(h['Title']);
  let white = clean(h['White']), black = clean(h['Black']);
  const ex = clean(explicitTitle);
  if (!title && !white && !black && ex) {
    const m = NAMES.exec(ex);
    if (m) { white = clean(m[1]); black = clean(m[2]); } else title = ex;
  }
  if (!title && !white && !black) return null;
  const date = /^(\d{4})/.exec((h['Date'] ?? h['UTCDate'] ?? '').trim());
  const event = clean(h['Event']);
  return {
    title, white, black,
    result: RESULTS[(h['Result'] ?? '').trim()] ?? null,
    event: event && event !== title ? event : null,
    round: clean(h['Round']),
    year: date ? date[1] : null,
  };
}

/** Überschrift: der ausdrückliche Titel, sonst „Weiß – Schwarz" (ein fehlender Name als `noName`). */
export function analysisHeadingText(h: AnalysisHeading, noName: string): string {
  return h.title ?? `${h.white ?? noName} – ${h.black ?? noName}`;
}

/** Zeile darunter: „1–0 · Event, Runde 3 · 2024" — nur, was da ist; leer = keine Zeile. */
export function analysisHeadingMeta(h: AnalysisHeading, roundLabel: (round: string) => string): string {
  const where = [h.event, h.round ? roundLabel(h.round) : null].filter(Boolean).join(', ');
  return [h.result, where, h.year].filter(Boolean).join(' · ');
}

/**
 * Mitgegebener Titel (Wunsch 2026-11-29: „aus den anderen Bereichen … das Buch/Kapitel und so mitgeben"): Einstiege, die nur
 * Stellung bzw. Zugfolge übergeben (Buchleser, Puzzles, Kalkulation, Repertoire-Trainer, Favoriten …), nennen hier, woher
 * die Stellung kommt. Unterwegs als Router-State `analysisTitle: { title, subtitle }` oder in der Adresse `?title=…&sub=…`
 * (teilbar, übersteht Neuladen und neuen Tab). Nur Text — die Vorlage setzt ihn per Interpolation, nie als HTML.
 */
export interface AnalysisTitleHint {
  title: string;
  subtitle: string | null;
}

/** Höchstlängen (Zeichen) — eine Adresse soll nicht beliebig wachsen, und mehr passt ohnehin nicht in die Kopfzeile. */
export const TITLE_HINT_MAX = 120;
export const SUBTITLE_HINT_MAX = 160;
/** Trenner der Teile einer Zeile („Buch · Kapitel · Seite 12"). */
export const TITLE_SEP = ' · ';

/** Text säubern: Steuerzeichen raus, Leerraum zusammenfassen, auf `max` kürzen (mit „…"); leer → null. */
function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const plain = Array.from(v, c => { const n = c.charCodeAt(0); return n < 32 || (n >= 127 && n < 160) ? ' ' : c; }).join('');
  const t = plain.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const chars = Array.from(t);   // nach Zeichen, nicht UTF-16-Einheiten — kein halbes Emoji am Ende
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : t;
}

/** Teile einer Zeile mit „ · " verbinden; leere und doppelte Teile fallen weg. Leer → null. */
export function joinTitleParts(...parts: (string | null | undefined | false)[]): string | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = typeof p === 'string' ? p.trim() : '';
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out.length ? out.join(TITLE_SEP) : null;
}

/** Titel + Unterzeile prüfen und kürzen; ohne Titel rückt die Unterzeile nach oben. null = nichts Brauchbares. */
export function titleHint(title: unknown, subtitle?: unknown): AnalysisTitleHint | null {
  const t = cleanText(title, TITLE_HINT_MAX);
  const s = cleanText(subtitle, SUBTITLE_HINT_MAX);
  if (!t) return s ? { title: cleanText(s, TITLE_HINT_MAX)!, subtitle: null } : null;
  return { title: t, subtitle: s && s !== t ? s : null };
}

/** Aus dem Router-State (`history.state.analysisTitle`) — fremde Formen ergeben null. */
export function titleHintFromState(state: unknown): AnalysisTitleHint | null {
  const raw = (state as { analysisTitle?: unknown } | null | undefined)?.analysisTitle;
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { title?: unknown; subtitle?: unknown };
  return titleHint(o.title, o.subtitle);
}

/** Aus der Adresse (`?title=`, `?sub=`). */
export function titleHintFromQuery(params: { get(name: string): string | null }): AnalysisTitleHint | null {
  return titleHint(params.get('title'), params.get('sub'));
}

/** Query-Teil für den Aufrufer: `{ title, sub }` (gekürzt; ohne Titel leer) — einfach in die `queryParams` mischen. */
export function titleHintQuery(title: string | null | undefined, subtitle?: string | null): Record<string, string> {
  const h = titleHint(title, subtitle);
  if (!h) return {};
  return h.subtitle ? { title: h.title, sub: h.subtitle } : { title: h.title };
}

/** Router-State für den Aufrufer: `{ analysisTitle: { title, subtitle } }` (gekürzt; ohne Titel leer). */
export function titleHintState(title: string | null | undefined, subtitle?: string | null): { analysisTitle?: AnalysisTitleHint } {
  const h = titleHint(title, subtitle);
  return h ? { analysisTitle: h } : {};
}

/** Was oben steht: Überschrift + Zeile darunter (leer = keine Zeile). */
export interface AnalysisHeadingView {
  text: string;
  meta: string;
}

/**
 * Vorrang (2026-11-29): Partie-Kopfzeilen mit Namen bzw. Kapitel/`Title` > mitgegebener Titel > null („Analyse").
 * Kommt beides — z. B. eine Buchpartie mit Namen UND Buch/Kapitel —, stehen die Namen oben und die Herkunft hängt an der
 * Zeile darunter: „1–0 · Tata Steel · 2024 · Mein Buch · Kapitel 3". So bleibt die Partie das Wichtigste, und die Herkunft
 * geht nicht verloren.
 */
export function analysisHeadingView(
  heading: AnalysisHeading | null, hint: AnalysisTitleHint | null, noName: string, roundLabel: (round: string) => string,
): AnalysisHeadingView | null {
  if (heading) {
    const text = analysisHeadingText(heading, noName);
    const origin = hint ? joinTitleParts(hint.title, hint.subtitle) : null;
    return { text, meta: joinTitleParts(analysisHeadingMeta(heading, roundLabel), origin !== text ? origin : null) ?? '' };
  }
  if (hint) return { text: hint.title, meta: hint.subtitle ?? '' };
  return null;
}
