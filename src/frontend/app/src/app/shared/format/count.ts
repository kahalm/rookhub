import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { pctLocale } from './pct';

/**
 * Ganze Zahl mit Tausendertrenner in der Sprache der Oberfläche (DESIGN 5.13): en „130,544“, de „130.544“. Sprachen ohne
 * registrierte Locale-Daten schreiben englisch (wie `formatPct`).
 */
export function formatCount(value: number, lang?: string | null): string {
  return value.toLocaleString(pctLocale(lang));
}

/** Zahl mit genau `digits` Nachkommastellen in der Sprache der Oberfläche: de „6,0“, en „6.0“ — statt `toFixed`. */
export function formatDecimal(value: number, digits: number, lang?: string | null): string {
  return value.toLocaleString(pctLocale(lang), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** `{{ n | count }}` — {@link formatCount} in der Sprache der Oberfläche. Unrein wie `PctPipe`, weil sie zur Laufzeit wechselt. */
@Pipe({ name: 'count', standalone: true, pure: false })
export class CountPipe implements PipeTransform {
  private readonly translate = inject(TranslateService, { optional: true });

  transform(value: number | null | undefined): string {
    return value == null ? '' : formatCount(value, this.translate?.currentLang());
  }
}
