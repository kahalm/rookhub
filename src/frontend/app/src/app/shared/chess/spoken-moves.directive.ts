import { AfterViewChecked, Directive, ElementRef, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { figurinesToLetters } from './keyboard-move.util';
import { figurineNotation } from './san-notation';

/**
 * Knopf oder Link, der einen Zug zeigt (DESIGN 5.14): bei Figurensymbolen bekommt er ein `aria-label` mit allem, was er
 * zeigt, die Symbole als Buchstaben der Sprache („♘f3 +0,3" → „Sf3 +0,3"). In den anderen Schreibweisen reicht der sichtbare Text,
 * dann gibt es keins. Teile mit eigenem `aria-label` zählen mit diesem, Icons und `aria-hidden` gar nicht.
 * Nicht an Knöpfen, die selbst ein `aria-label` setzen.
 */
@Directive({ selector: '[appSpokenMoves]', standalone: true })
export class SpokenMovesDirective implements AfterViewChecked {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly translate = inject(TranslateService, { optional: true });
  private label: string | null = null;

  ngAfterViewChecked(): void {
    const next = figurineNotation()
      ? figurinesToLetters(shownText(this.el), this.translate?.currentLang()).replace(/\s+/g, ' ').trim() || null
      : null;
    if (next === this.label) return;
    this.label = next;
    if (next) this.el.setAttribute('aria-label', next); else this.el.removeAttribute('aria-label');
  }
}

/** Sichtbarer Text; Elemente sind durch Leerzeichen getrennt, damit „♘f3" und „+0,3" nicht zusammenkleben. */
function shownText(node: Node): string {
  let out = '';
  node.childNodes.forEach(c => {
    if (c.nodeType === Node.TEXT_NODE) out += c.textContent;
    else if (c instanceof HTMLElement && c.tagName !== 'MAT-ICON' && c.getAttribute('aria-hidden') !== 'true')
      out += ` ${c.getAttribute('aria-label') ?? shownText(c)} `;
  });
  return out;
}
