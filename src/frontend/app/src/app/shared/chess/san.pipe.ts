import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { localizeSan, localizeSanText } from './keyboard-move.util';
import { sanNotation, spokenNotation } from './san-notation';

/**
 * UI-Sweep 2026-10-11 (r2-rg-notation): ein englischer SAN-Zug (bzw. mit `text` eine ganze Zugfolge)
 * in der gewählten Zugschreibweise (`san-notation.ts`; Vorgabe die Figurenbuchstaben der Oberflächensprache,
 * „Nf3" → „Sf3" auf Deutsch/Kroatisch, „Hf3" auf Ungarisch). `spoken`/`spokenText` sind die Form für
 * `aria-label` und Live-Bereiche: Buchstaben statt Figurensymbole. Eine Stelle für alle Anzeige-Zuglisten, damit auf einer Seite nicht deutsch und englisch
 * durcheinander stehen. Speicherung und PGN-Export bleiben englisch (dort nie diese Pipe benutzen; Zug-Eingabe: `englishMoves`).
 *
 * <p>Unrein, weil Sprache und Schreibweise zur Laufzeit wechseln; die Arbeit je Aufruf ist ein Regex-Ersatz. Ohne
 * TranslateService (Specs ohne Übersetzung) bleibt der Zug englisch.</p>
 */
@Pipe({ name: 'san', standalone: true, pure: false })
export class SanPipe implements PipeTransform {
  private readonly translate = inject(TranslateService, { optional: true });

  transform(san: string | null | undefined, mode: 'move' | 'text' | 'spoken' | 'spokenText' = 'move'): string {
    if (!san) return san ?? '';
    const lang = this.translate?.currentLang() ?? null;
    const notation = mode === 'spoken' || mode === 'spokenText' ? spokenNotation() : sanNotation();
    return mode === 'text' || mode === 'spokenText' ? localizeSanText(san, lang, notation) : localizeSan(san, lang, notation);
  }
}
