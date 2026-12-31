import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { TreeFilter, TreeSource } from '@lh/core/league.models';
import { cardCount, cardLang } from './card-lang';
import { TREE_SPEEDS, TREE_YEARS, normalizeTreeFilter, toggleSpeed } from './tree-filter';

/**
 * Filterleiste der Spielerkarte (0.617.0, Wunsch 2026-09-30: „auch an der Stelle will ich die vollen Filtermöglichkeiten"):
 * Brett / Brett + online / Online, Zeitformat der Online-Partien, unsichere Konten, letzte x Jahre. Sie gilt für das
 * Eröffnungsprofil UND den Eröffnungsbaum der Karte; den Stand hält die Karte (gemerkt je Gerät). Die Leiste zeigt den
 * WIRKSAMEN Filter (<see cref="active"/>) und meldet Änderungen am gemerkten (<see cref="filter"/>).
 */
@Component({
  selector: 'lh-tree-filter-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <div class="tree-filter">
      @if (onlineGames > 0) {
        <div class="seg" role="group" [attr.aria-label]="'playerCard.sourceGroup' | translate">
          @for (o of sources; track o.k) {
            <button type="button" [attr.aria-pressed]="active.source === o.k" [disabled]="o.k === 'board' && !boardGames"
                    (click)="setSource(o.k)">{{ o.label | translate }}</button>
          }
        </div>
        @if (active.source !== 'board') {
          <div class="chips" role="group" [attr.aria-label]="'playerCard.speedGroup' | translate">
            <button type="button" class="fchip" [attr.aria-pressed]="!active.speeds.length" (click)="setSpeeds([])">{{ 'playerCard.allSpeeds' | translate }}</button>
            @for (sp of speedOptions; track sp.key) {
              <button type="button" class="fchip" [attr.aria-pressed]="active.speeds.includes(sp.key)" (click)="flipSpeed(sp.key)">{{ sp.label | translate }}</button>
            }
          </div>
          @if (!token && unsure) {
            <label class="check small" [title]="'playerCard.unsureTitle' | translate"><input type="checkbox" [checked]="active.withUnsure" (change)="setWithUnsure($any($event.target).checked)" />
              {{ 'playerCard.unsure' | translate }}@if (unsureGames > 0) { ({{ (unsureGames === 1 ? 'playerCard.gamesOne' : 'playerCard.games') | translate: { n: cnt(unsureGames) } }}) }</label>
          }
        }
      }
      <label class="field inline small">{{ 'playerCard.period' | translate }}
        <select (change)="setYears($any($event.target).value)">
          <option value="" [selected]="!active.years">{{ 'playerCard.allYears' | translate }}</option>
          @for (y of yearOptions; track y) {
            <option [value]="y" [selected]="active.years === y">{{ (y === 1 ? 'playerCard.lastYear' : 'playerCard.lastYears') | translate: { n: y } }}</option>
          }
        </select>
      </label>
    </div>
  `,
})
export class TreeFilterBarComponent {
  private readonly translate = inject(TranslateService, { optional: true });
  /** Der gemerkte Filter — Änderungen setzen darauf auf. */
  @Input({ required: true }) filter!: TreeFilter;
  /** Der wirksame (ohne Online-Partien nur Brett, ohne Brettpartien gleich online) — den zeigt die Leiste. */
  @Input({ required: true }) active!: TreeFilter;
  @Input() boardGames = 0;
  @Input() onlineGames = 0;
  /** Davon aus unsicheren Konten — zählen nur mit dem Schalter. */
  @Input() unsureGames = 0;
  /** Teilen-Link: nur gesicherte Konten, also kein Schalter. */
  @Input() token: string | null = null;
  /** Den Schalter überhaupt anbieten (Spielervorbereitung: nur mit `prep.manage`). */
  @Input() unsure = true;
  @Output() readonly changed = new EventEmitter<TreeFilter>();

  readonly sources: { k: TreeSource; label: string }[] = [
    { k: 'board', label: 'playerCard.sourceBoard' }, { k: 'both', label: 'playerCard.sourceBoth' }, { k: 'online', label: 'playerCard.sourceOnline' },
  ];
  readonly speedOptions = TREE_SPEEDS;
  readonly yearOptions = TREE_YEARS;

  cnt(n: number): string { return cardCount(n, cardLang(this.translate)); }

  setSource(source: TreeSource): void { this.emit({ ...this.filter, source }); }
  setSpeeds(speeds: string[]): void { this.emit({ ...this.filter, speeds }); }
  flipSpeed(key: string): void { this.setSpeeds(toggleSpeed(this.active.speeds, key)); }
  setWithUnsure(withUnsure: boolean): void { this.emit({ ...this.filter, withUnsure }); }

  setYears(value: string): void {
    const years = Number(value);
    this.emit({ ...this.filter, years: TREE_YEARS.includes(years) ? years : null });
  }

  private emit(f: TreeFilter): void {
    this.changed.emit(normalizeTreeFilter(f));
  }
}
