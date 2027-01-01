import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, computed, inject, signal, viewChild, viewChildren } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { DuelKind } from './endgame-duels';
import { keepFocus } from './endgame-focus';
import { EndgameGuide } from './endgame-guide';
import { EndgameGuideDiagramComponent } from './endgame-guide-diagram.component';
import { EndgameGuideExampleComponent } from './endgame-guide-example.component';
import { EndgameGuideService, guideLang } from './endgame-guide.service';
import { shortcutOf } from '../../shared/shortcuts/shortcuts';
import { offerShortcuts } from '../../shared/shortcuts/shortcut.service';

export interface EndgameGuideData {
  /** Einheit des Inhalts (`themeGuide`, `duelGuide`). */
  unit: string;
  /** Gewählte Startstellung; gibt es zu ihr einen Zusatz, steht er zuerst. */
  kind: DuelKind | null;
  /** Textschlüssel der Übung für die Zeile unter dem Titel. */
  names: readonly string[];
  /** Die eigene Stellung kann gespiegelt oder gedreht sein, und das ist nicht selbstverständlich. */
  mirrored: boolean;
}

/** „So geht’s“ einer Übung: Ziel, Schritte mit Diagrammen, Beispiel zum Durchspielen, typische Fehler. Die Übung dahinter bleibt stehen. */
@Component({
  selector: 'app-endgame-guide-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, MatButtonModule, MatDialogModule, TranslatePipe, LoadErrorComponent, LoadingSpinnerComponent, EndgameGuideDiagramComponent, EndgameGuideExampleComponent],
  host: { '(window:keydown)': 'onKey($event)' },
  template: `
    <h2 mat-dialog-title>{{ 'endgames.guide.open' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint guide" tabindex="-1" #content>
      <p class="names rh-dots">@for (n of data.names; track n) { <span>{{ n | translate }}</span> }</p>
      @if (unit(); as u) {
        <p class="goal"><strong>{{ 'endgames.guide.goal' | translate }}:</strong>&ngsp;<span [attr.lang]="lang">{{ u.goal }}</span></p>
        @if (data.mirrored) { <p class="hint">{{ 'endgames.guide.mirrored' | translate }}</p> }
        @if (extra(); as e) {
          <h3>{{ 'endgames.startPosition' | translate }}: {{ 'endgames.kinds.' + data.kind + '.title' | translate }}</h3>
          <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ $implicit: e }" />
        }
        <h3>{{ (extra() ? 'endgames.guide.basics' : 'endgames.guide.steps') | translate }}</h3>
        <ng-container [ngTemplateOutlet]="part" [ngTemplateOutletContext]="{ $implicit: u }" />
        <h3>{{ 'endgames.guide.mistakes' | translate }}</h3>
        <ul class="mistakes">
          @for (m of u.mistakes; track $index) {
            <li class="row">
              <p class="text" [attr.lang]="lang">{{ m.text }}</p>
              @if (m.fen) { <app-endgame-guide-diagram class="diagram" [diagram]="m" [flipped]="flipped()" brush="red" /> }
            </li>
          }
        </ul>
      } @else if (failed()) {
        <app-load-error [error]="error()" (retry)="retry()" />
      } @else {
        <app-loading-spinner />
      }
      <ng-template #part let-p>
        <ol class="steps">
          @for (s of p.steps; track $index) {
            <li class="row">
              <div class="text" [attr.lang]="lang"><h4>{{ $index + 1 }}. {{ s.title }}</h4><p>{{ s.text }}</p></div>
              @if (s.fen) { <app-endgame-guide-diagram class="diagram" [diagram]="s" [flipped]="flipped()" /> }
            </li>
          }
        </ol>
        @if (p.example) {
          <section [attr.aria-label]="'endgames.guide.example' | translate">
            <h4 class="example-title">{{ 'endgames.guide.example' | translate }}</h4>
            <app-endgame-guide-example [example]="p.example" [flipped]="flipped()" [lang]="lang" />
          </section>
        }
      </ng-template>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button color="primary" type="button" mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; min-height: 0; height: 100%; }
    .guide { --rh-mini-coords: flex; flex: 1 1 auto; max-height: calc(92vh - 9rem); line-height: 1.5; color: var(--mat-sys-on-surface); }
    .guide p { margin: 0; }
    .names, .hint { font-size: 0.875rem; color: var(--mat-sys-on-surface-variant); }
    .guide .goal { margin-top: 12px; font-size: 1.05rem; }
    .guide .hint { margin-top: 8px; }
    h3 { margin: 24px 0 12px; font-size: 1.2rem; font-weight: 600; line-height: 1.3; }
    h4 { margin: 0 0 4px; font-size: 1rem; font-weight: 600; line-height: 1.35; }
    .example-title { margin: 20px 0 8px; }
    ol, ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 20px; }
    .row { display: flex; flex-direction: row-reverse; justify-content: flex-end; align-items: flex-start; gap: 12px 20px; }
    .diagram { flex: 0 0 auto; width: max(120px, min(100%, 232px, calc(100cqh - 28px))); }
    .text { flex: 1 1 0; min-width: 0; max-width: 75ch; overflow-wrap: break-word; }
    @media (max-width: 599.98px) {
      h2 { padding-left: 16px; padding-right: 16px; }
      .guide { padding-left: 16px; padding-right: 16px; }
      .row { flex-direction: column; align-items: stretch; }
      .row .text { flex: none; }
      .diagram { align-self: center; width: max(120px, min(100%, 264px, calc(100cqh - 28px))); }
    }
  `],
})
export class EndgameGuideDialogComponent {
  protected readonly data = inject<EndgameGuideData>(MAT_DIALOG_DATA);
  private readonly service = inject(EndgameGuideService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly examples = viewChildren(EndgameGuideExampleComponent);
  private readonly content = viewChild.required('content', { read: ElementRef<HTMLElement> });
  private readonly injector = inject(Injector);

  /** Sprache des Inhalts, für Vorleser: Sie weicht von der Oberfläche ab, wo es nur die englische Fassung gibt. */
  protected readonly lang = guideLang(this.translate.currentLang());
  private readonly guide = signal<EndgameGuide | null>(null);
  protected readonly failed = signal(false);
  protected readonly error = signal<unknown>(null);
  protected readonly unit = computed(() => this.guide()?.[this.data.unit] ?? null);
  protected readonly extra = computed(() => this.data.kind && this.unit()?.kinds?.[this.data.kind] || null);
  /** Aus der Sicht des Lernenden. */
  protected readonly flipped = computed(() => this.unit()?.example.side === 'b');

  constructor() {
    offerShortcuts(() => this.examples().length ? ['previous', 'next'] : []);
    this.load();
  }

  load(): void {
    this.failed.set(false);
    this.service.load(this.lang).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: g => { this.guide.set(g); this.failed.set(!g[this.data.unit]); },
      error: e => { this.error.set(e); this.failed.set(true); },
    });
  }

  /** Der Knopf verschwindet sofort: Der Fokus geht auf den Inhalt und bleibt dort, wenn der Text da ist. */
  protected retry(): void { this.load(); keepFocus(this.injector, this.content); }

  /** Pfeiltasten blättern im Beispiel mit dem Fokus, sonst im ersten sichtbaren. */
  protected onKey(e: KeyboardEvent): void {
    if (!isBoardHotkey(e, this.host)) return;
    const area = this.host.querySelector('.guide')!.getBoundingClientRect();
    const example = this.examples().find(x => x.focused) ?? this.examples().find(x => x.inView(area));
    if (example?.key(shortcutOf(e))) e.preventDefault();
  }

  /**
   * Inhalts-Dialog (DESIGN 5.6), am Handy und in niedrigen Fenstern das ganze Fenster (`.endgame-guide-panel`, styles.scss). Ein eigener Verlaufseintrag macht die Zurück-Taste zum Schließen: Ohne ihn
   * verließe sie die Übung, und die Partie wäre weg.
   */
  static open(dialog: MatDialog, data: EndgameGuideData): MatDialogRef<EndgameGuideDialogComponent> {
    history.pushState({ ...(history.state ?? {}), rhEndgameGuide: true }, '');
    const ref = dialog.open(EndgameGuideDialogComponent, { data, autoFocus: 'dialog', panelClass: 'endgame-guide-panel' });
    ref.afterClosed().subscribe(() => { if (history.state?.rhEndgameGuide) history.back(); });
    return ref;
  }
}
