import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { ChessMaxim, ChessMaximsService, localizeMaxim, readerJump, sourcePlace } from '../../shared/maxims/chess-maxims.service';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';

/**
 * Seite „Merksätze“ (0.917.0, Wunsch 2026-11-09: „mach irgendwo in RookHub einen Link, wo diese Merksätze aufgelistet sind —
 * jeweils aufklappbar mit Erklärungen + Quellen + Links, sofern der Spieler Zugriff auf die E-Books hat“). Je Kategorie die
 * Sätze als Aufklapp-Tafeln: wann er passt, die Buchstellen mit Zitat; verlinkt nur, was der Server als zugänglich meldet.
 * `?m=<kennung>` klappt einen Satz auf und scrollt hin (Sprung aus dem (i) einer Erklärung).
 */
@Component({
  selector: 'app-maxims',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatExpansionModule, MatProgressSpinnerModule, TranslatePipe, HelpHintComponent, LoadErrorComponent],
  template: `
    <div class="maxims-page">
      <div class="header">
        <h1 class="overview-title">{{ 'maxims.title' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint icon="info_outline" [text]="'maxims.intro' | translate" /></span></h1>
      </div>
      @if (state() === 'error') {
        <app-load-error (retry)="maxims.retry()" />
      } @else if (list(); as all) {
        <p class="count">{{ 'maxims.count' | translate: { count: all.length } }}</p>
        @for (g of groups(); track g.category) {
          <h2>{{ g.category }}</h2>
          <mat-accordion multi>
            @for (m of g.items; track m.id) {
              <mat-expansion-panel [id]="'m-' + m.id" [expanded]="m.id === openId()">
                <mat-expansion-panel-header><mat-panel-title class="text">{{ m.text }}</mat-panel-title></mat-expansion-panel-header>
                <p class="label">{{ 'maxims.when' | translate }}</p>
                <p class="when">{{ m.when }}</p>
                <p class="label">{{ 'maxims.books' | translate }}</p>
                <ul class="sources">
                  @for (s of m.sources; track $index) {
                    <li>
                      @if (s.accessible) {
                        <a [routerLink]="['/ebooks', s.ebookId]" [queryParams]="jump(s)">{{ s.author }} — <em>{{ s.title }}</em></a>
                      } @else { <span>{{ s.author }} — <em>{{ s.title }}</em></span> }
                      @if (s.year) { <span class="where"> ({{ s.year }})</span> }
                      @if (s.page) { <span class="where"> · {{ 'maxims.page' | translate: { page: s.page } }}</span> }
                      @else if (where(s); as w) { <span class="where"> · {{ w }}</span> }
                      @if (!s.accessible) { <span class="where"> · {{ 'maxims.noAccess' | translate }}</span> }
                      @if (s.quote) { <q>{{ s.quote }}</q> }
                    </li>
                  }
                </ul>
              </mat-expansion-panel>
            }
          </mat-accordion>
        }
      } @else {
        <div class="center"><mat-spinner diameter="40" /></div>
      }
    </div>
  `,
  styles: [`
    .maxims-page { max-width: 860px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
    .header h1 { margin: 0; }
    .count { margin: 8px 0 0; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
    h2 { font-size: 1.05rem; margin: 20px 0 8px; }
    /* UI-Sweep 2026-11-10 (d10-rk-merksaetze-zeile-feste-hoehe): mehrzeilige Sätze lassen die Kopfzeile wachsen statt in
       Materials fester 48-px-Höhe angeschnitten zu werden. */
    :host { --mat-expansion-header-collapsed-state-height: auto; --mat-expansion-header-expanded-state-height: auto;
      /* Fläche wie die Karten: Materials Vorgabe ist der Seitengrund, im dunklen Design blieb vom Kasten nichts übrig. */
      --mat-expansion-container-background-color: var(--mat-sys-surface-container-low); }
    mat-expansion-panel + mat-expansion-panel { border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    mat-expansion-panel-header { min-height: 48px; padding-top: 10px; padding-bottom: 10px; }
    .text { font-weight: 500; white-space: normal; line-height: 1.35; padding: 0; }
    .label { margin: 8px 0 2px; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant); }
    .when { margin: 0; line-height: 1.45; }
    .sources { margin: 0; padding-left: 18px; line-height: 1.45; }
    .sources li { margin: 6px 0; overflow-wrap: anywhere; }
    .sources a { color: inherit; }
    .where { color: var(--mat-sys-on-surface-variant); font-size: 0.85rem; }
    q { display: block; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
    .center { display: flex; justify-content: center; padding: 32px; }
  `],
})
export class MaximsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly translate = inject(TranslateService);
  protected readonly maxims = inject(ChessMaximsService);
  /** Lade-/Fehlerzustand: ein gescheiterter Abruf zeigt `app-load-error` statt „0 Merksätze“ (Codereview F3-003). */
  readonly state = toSignal(this.maxims.state$);
  readonly list = computed(() => { const s = this.state(); return Array.isArray(s) ? s : undefined; });
  readonly openId = toSignal(this.route.queryParamMap.pipe(map(q => q.get('m'))), { initialValue: null });
  private readonly scrolled = signal(false);

  /** Kategorien in der Reihenfolge der Liste. */
  readonly groups = computed(() => {
    const out: { category: string; items: ChessMaxim[] }[] = [];
    const lang = this.translate.currentLang();
    for (const m of (this.list() ?? []).map(x => localizeMaxim(x, lang))) {
      const g = out.find(x => x.category === m.category);
      if (g) g.items.push(m); else out.push({ category: m.category, items: [m] });
    }
    // Sprung aus einer Erklärung: nach dem Rendern zum aufgeklappten Satz scrollen (einmal).
    const id = this.openId();
    if (id && out.length && !this.scrolled()) {
      setTimeout(() => { document.getElementById('m-' + id)?.scrollIntoView({ block: 'center' }); this.scrolled.set(true); });
    }
    return out;
  });

  readonly jump = readerJump;
  readonly where = sourcePlace;
}
