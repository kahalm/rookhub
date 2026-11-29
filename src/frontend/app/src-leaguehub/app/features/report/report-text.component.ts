import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { InlinePart, SummaryBlock, parseSummary } from '@rh/features/games/summary/summary-markdown.util';
import { localizeSanText } from '@rh/shared/chess/keyboard-move.util';

/**
 * Hochgeladener Berichtstext (1.048.0, Markdown wie die Zusammenfassungen): Überschriften, Absätze, Listen, Zitate, Trennlinie,
 * Tabellen mit fett/kursiv — gerendert über das Template, nie per innerHTML. Diagramme, Bücher und Merksatz-Zeilen im Text
 * fallen weg (Diagramme zeichnet die Seite selbst, Merksätze kommen per Kennung). Züge in englischer Notation werden deutsch
 * (Sf3 statt Nf3), wie überall in LeagueHub.
 */
@Component({
  selector: 'lh-report-text',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (b of blocks(); track $index) {
      @switch (b.kind) {
        @case ('heading') { <h4 class="rt-h">@for (p of b.parts; track $index) {<span [class.i]="p.italic">{{ de(p) }}</span>}</h4> }
        @case ('paragraph') { <p>@for (p of b.parts; track $index) {<span [class.b]="p.bold" [class.i]="p.italic">{{ de(p) }}</span>}</p> }
        @case ('quote') { <blockquote>@for (p of b.parts; track $index) {<span [class.b]="p.bold" [class.i]="p.italic">{{ de(p) }}</span>}</blockquote> }
        @case ('list') {
          @if (b.ordered) {
            <ol>@for (it of b.items; track $index) { <li>@for (p of it; track $index) {<span [class.b]="p.bold" [class.i]="p.italic">{{ de(p) }}</span>}</li> }</ol>
          } @else {
            <ul>@for (it of b.items; track $index) { <li>@for (p of it; track $index) {<span [class.b]="p.bold" [class.i]="p.italic">{{ de(p) }}</span>}</li> }</ul>
          }
        }
        @case ('rule') { <hr /> }
        @case ('table') {
          <div class="rt-tbl"><table>
            <thead><tr>@for (c of b.head; track $index) { <th>@for (p of c; track $index) {<span [class.b]="p.bold" [class.i]="p.italic">{{ de(p) }}</span>}</th> }</tr></thead>
            <tbody>@for (r of b.rows; track $index) { <tr>@for (c of r; track $index) { <td>@for (p of c; track $index) {<span [class.b]="p.bold" [class.i]="p.italic">{{ de(p) }}</span>}</td> }</tr> }</tbody>
          </table></div>
        }
      }
    }
  `,
  styles: [`
    :host { display: block; line-height: 1.5; }
    p, ul, ol, blockquote { margin: 0 0 8px; }
    .rt-h { margin: 10px 0 4px; font: 600 17px/1.2 var(--cond); }
    .b { font-weight: 700; }
    .i { font-style: italic; }
    blockquote { border-left: 3px solid var(--line); padding-left: 10px; color: var(--muted); }
    .rt-tbl { overflow-x: auto; }
    table { border-collapse: collapse; font-size: 14px; }
    th, td { border-bottom: 1px solid var(--line); padding: 4px 8px; text-align: left; }
  `],
})
export class ReportTextComponent {
  readonly markdown = input<string | null | undefined>(null);
  readonly blocks = computed<SummaryBlock[]>(() => {
    const md = this.markdown();
    if (!md?.trim()) return [];
    return parseSummary(md).filter(b => ['heading', 'paragraph', 'quote', 'list', 'rule', 'table'].includes(b.kind));
  });
  de(p: InlinePart): string {
    return p.code ? p.text : localizeSanText(p.text, 'de');
  }
}
