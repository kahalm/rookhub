import { localizeSanText } from '../../shared/chess/keyboard-move.util';
import type { RepertoireLine } from './repertoire-viewer.service';

/** Für den Vergleich: klein, ohne Zugnummern („1. e4 e5 2. Sf3“ und „e4 e5 Sf3“ sind dasselbe), ein Leerzeichen. */
export function searchForm(text: string): string {
  return text.toLowerCase().replace(/\b\d+\s*(?:\.+|…)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * „Linien durchsuchen“ der Linien-Seite: Kapitel, Name, Eröffnung und Züge (englisch und in der Schreibweise der
 * Oberfläche). Merkt sich die Texte je Linienstand und das letzte Ergebnis — die Seite fragt bei jedem Prüflauf.
 */
export class LineSearch {
  private texts = new WeakMap<RepertoireLine, string>();
  private lang: string | null = null;
  private last: { lines: readonly RepertoireLine[]; query: string; hits: RepertoireLine[] } | null = null;

  /** `sansOf` = die Züge der ganzen Linie (die Zeile zeigt nur ihren Anfang). */
  constructor(private readonly sansOf: (line: RepertoireLine) => readonly string[]) {}

  apply(lines: RepertoireLine[], query: string, lang: string | null): RepertoireLine[] {
    const wanted = searchForm(query);
    if (!wanted) return lines;
    if (lang !== this.lang) { this.lang = lang; this.texts = new WeakMap(); this.last = null; }
    if (this.last?.lines === lines && this.last.query === wanted) return this.last.hits;
    const hits = lines.filter(l => this.textOf(l).includes(wanted));
    this.last = { lines, query: wanted, hits };
    return hits;
  }

  private textOf(line: RepertoireLine): string {
    let text = this.texts.get(line);
    if (text === undefined) {
      const names = [line.chapter, line.white, line.black, line.opening].join(' | ');
      const moves = this.sansOf(line).join(' ');
      text = searchForm([names, localizeSanText(names, this.lang), moves, localizeSanText(moves, this.lang)].join(' | '));
      this.texts.set(line, text);
    }
    return text;
  }
}
