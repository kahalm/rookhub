import { pctLocale } from './pct';

/**
 * Ganze Zahl mit Tausendertrenner in der Sprache der Oberfläche (DESIGN 5.13): en „130,544“, de „130.544“. Sprachen ohne
 * registrierte Locale-Daten schreiben englisch (wie `formatPct`).
 */
export function formatCount(value: number, lang?: string | null): string {
  return value.toLocaleString(pctLocale(lang));
}
