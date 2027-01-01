import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Sort } from '@angular/material/sort';
import { formatResult } from '@rh/shared/format/result';
import { CrawlerPairing, DisplayPairing, TeamPairingResponse, TournamentPairing } from '@rh/core/models';

/**
 * Geteilte Tabellen-Logik für die Turnier-Ansichten (authentifiziert =
 * tournament-detail, öffentlich = public-tournament). Reine Funktionen/Konstanten
 * ohne Komponenten-State — die unterschiedliche Favoriten-Ablage der beiden
 * Komponenten (Server vs. localStorage) bleibt dort; Filtern + Sortieren für beide:
 * `displayedTables` in tournament-favorites.util.
 */

export const PLAYER_COLUMNS = ['fav', 'snr', 'title', 'name', 'fideId', 'elo', 'country', 'team', 'board'];
export const TEAM_COLUMNS = ['fav', 'rank', 'name', 'points'];
export const PAIRING_COLUMNS = ['board', 'white', 'result', 'black'];

/** Die Titel, die die Titelspalte zeigt (FIDE-Titel, offen und Frauen). */
export const CHESS_TITLES: ReadonlySet<string> = new Set(['GM', 'IM', 'FM', 'CM', 'WGM', 'WIM', 'WFM', 'WCM']);

/**
 * Der Titel eines Spielers, wenn es ein echter ist — sonst `null`. In manchen Startlisten (gemessen an einer
 * slowakischen Extraliga) steht im Titelfeld etwas anderes, z. B. „Z56", „Z41" oder „N"; das zeigte die Spalte
 * „Titel" und am Handy fett vor dem Namen (UI-Sweep 2026-10-10, t-title-col). Die Zuordnung im Crawler bleibt,
 * die Anzeige filtert.
 */
export function chessTitle(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim().toUpperCase();
  return CHESS_TITLES.has(t) ? t : null;
}

/** Generisches Sortieren nach `sort.active`/`sort.direction`; ohne aktive Sortierung unverändert. */
export function sortTableData<T extends object>(data: T[], sort: Sort): T[] {
  if (!sort.active || sort.direction === '') return data;
  const dir = sort.direction === 'asc' ? 1 : -1;
  const key = sort.active === 'team' ? 'teamName' : sort.active === 'board' ? 'boardNumber' : sort.active;
  // Die Vereinsspalte zeigt ohne eigenen Verein den uebernommenen — sortiert wird nach dem GEZEIGTEN.
  // Ebenso der Titel: nur echte Titel zaehlen, der Rest sortiert wie „ohne Titel".
  const value = (item: T) => {
    const row = item as Record<string, unknown>;
    return (key === 'teamName' ? row['teamName'] ?? row['club']
      : key === 'title' ? chessTitle(typeof row['title'] === 'string' ? row['title'] : null) : row[key]) ?? '';
  };
  return [...data].sort((a, b) => {
    const valA = value(a);
    const valB = value(b);
    if (typeof valA === 'number' && typeof valB === 'number') return (valA - valB) * dir;
    return String(valA).localeCompare(String(valB)) * dir;
  });
}

/**
 * Wandelt die Crawler-Paarungs-Antwort in {@link DisplayPairing}[] um. Das Format
 * ist je Turniertyp unterschiedlich: Team-Paarungen tragen `homeTeam`, Einzel-
 * Paarungen `boardNumber`/`white`/`black`. `hasTeamPairings` meldet den erkannten Typ.
 */
export function toDisplayPairings(raw: CrawlerPairing[]): { pairings: DisplayPairing[]; hasTeamPairings: boolean } {
  if (raw.length > 0 && isTeamPairing(raw[0])) {
    return {
      hasTeamPairings: true,
      pairings: raw.filter(isTeamPairing).map((item): DisplayPairing => ({
        board: item.matchNumber,
        white: item.homeTeam,
        black: item.awayTeam,
        result: item.homeScore != null ? `${item.homeScore} : ${item.awayScore}` : '',
      })),
    };
  }
  return {
    hasTeamPairings: false,
    pairings: raw.filter(isIndividualPairing).map((item): DisplayPairing => ({
      board: item.boardNumber,
      white: item.white,
      black: item.black,
      result: item.result ?? '',
    })),
  };
}

/** Mannschafts-Paarung (Crawler `TeamPairingResponse`) statt Einzel-Paarung? */
function isTeamPairing(item: CrawlerPairing): item is TeamPairingResponse {
  return 'homeTeam' in item && item.homeTeam !== undefined;
}

function isIndividualPairing(item: CrawlerPairing): item is TournamentPairing {
  return !isTeamPairing(item);
}


/** Dezimalzeichen je Sprache, einmal ueber Intl ermittelt. */
const decimalSeparators = new Map<string, string>();

function decimalSeparator(lang: string): string {
  let sep = decimalSeparators.get(lang);
  if (sep === undefined) {
    try {
      sep = new Intl.NumberFormat(lang).formatToParts(1.5).find(p => p.type === 'decimal')?.value ?? '.';
    } catch {
      sep = '.';   // unbekannte Sprachkennung
    }
    decimalSeparators.set(lang, sep);
  }
  return sep;
}

/**
 * UI-Sweep 2026-11-10 (d10-t-ergebnis-dezimalpunkt): Ergebnis- und Punkte-Texte kommen vom Crawler mit
 * Dezimalpunkt („1.5 : 6.5"); angezeigt im Zahlenformat der App-Sprache („1,5 : 6,5" in de).
 * Ganze Zahlen und alles ohne Dezimalstelle bleiben unveraendert.
 */
export function localScore(text: string | number | null | undefined, lang: string | null | undefined): string {
  if (text === null || text === undefined) return '';
  // Einzelergebnis mit Halbgeviertstrich („0–1“, „½–½“) wie überall (DESIGN 5.13); chess-results schickt den Bindestrich.
  const raw = formatResult(String(text)) || String(text);
  const sep = decimalSeparator(lang || 'en');
  return sep === '.' ? raw : raw.replace(/(\d)\.(\d)/g, `$1${sep}$2`);
}

/** `{{ p.result | localScore }}` in der aktuellen Oberflaechensprache; unrein wie tournamentDate, die Sprache kann wechseln. */
@Pipe({ name: 'localScore', standalone: true, pure: false })
export class LocalScorePipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  private last?: { text: string | number | null | undefined; lang: string; out: string };

  transform(text: string | number | null | undefined): string {
    const lang = this.translate.currentLang() || 'en';
    const last = this.last;
    if (last && last.text === text && last.lang === lang) return last.out;
    const out = localScore(text, lang);
    this.last = { text, lang, out };
    return out;
  }
}
