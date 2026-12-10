import { ChangeDetectionStrategy, Component, LOCALE_ID, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { engineTagKey, isEngineOffline } from '@rh/features/analysis/external-engine.service';
import { formatNodes } from '@rh/features/analysis/engine-lines.util';
import { EngineLineComponent } from '@rh/features/games/engine-line.component';
import { SanPipe } from '@rh/shared/chess/san.pipe';
import { requireAccount } from '../../../core/require-account';
import { LiveBoardEnginesService, PIN_LINES, PinStatus, PinnedBoard } from './live-board-engines.service';
import { LiveStudy } from './live-study';
import { BROWSER_ENGINE, LivePin, LivePinTarget, isSharedPin } from './live-pins';

/** Zustände, die statt der Linien als Satz dastehen (solange es für die Stellung noch keine Linien gibt). */
const NOTES: readonly PinStatus[] = ['waiting', 'busy', 'offline', 'login', 'failed', 'position', 'expired'];

/**
 * Feste Engine eines Live-Bretts (1.119.0): Knopf mit der Engine-Auswahl und — mit gewählter Engine — Name, Tiefe und die
 * besten Linien unter dem Brett. Gerechnet und verteilt wird im {@link LiveBoardEnginesService}.
 */
@Component({
  selector: 'app-live-board-pin',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, SanPipe, EngineLineComponent],
  template: `
    <div class="pin-head">
      @if (pin()) {
        <span class="pin-name" [title]="name() ?? ''">{{ name() ?? ('analysis.engineBrowser' | translate) }}</span>
        @if (board().byNodes()) {
          @if (board().nodes(); as n) { <span class="pin-depth">{{ 'tournaments.live.nodes' | translate:{ nodes: nodesText(n) } }}</span> }
        } @else if (board().depth(); as d) { <span class="pin-depth">{{ 'tournaments.live.depth' | translate:{ depth: d } }}</span> }
      }
      @if (!readonly()) {<button mat-icon-button type="button" class="pin-btn" [class.on]="!!pin()" [matMenuTriggerFor]="menu" (menuOpened)="engines.loadEngines()"
              [attr.aria-label]="'tournaments.live.pin.choose' | translate" [title]="'tournaments.live.pin.choose' | translate">
        <mat-icon>memory</mat-icon>
      </button>}
    </div>
    @if (pin()) {
      @if (note(); as n) {
        <p class="pin-note" role="status">{{ 'tournaments.live.pin.' + n | translate }}</p>
      } @else {
        <!-- Immer gleich viele Zeilen: beim Zugwechsel springt die Karte nicht -->
        <ol class="pin-lines">
          @for (i of slots(); track i) {
            @if (board().lines()[i]; as l) {
              <li><span class="pin-eval" [class.white]="l.positive">{{ l.evalText }}</span><span class="pin-san" [title]="l.san | san:'text'">@if (study(); as st) {<app-engine-line [fen]="st.fen()" [san]="l.san" [active]="st.session.activeLine()" (picked)="st.playLine($event.line, $event.at)" />} @else {{{ l.san | san:'text' }}}</span></li>
            } @else { <li aria-hidden="true">&nbsp;</li> }
          }
        </ol>
      }
    }
    <mat-menu #menu="matMenu">
      <ng-template matMenuContent>
        <button mat-menu-item role="menuitemradio" [attr.aria-checked]="!pin()" (click)="choose(null)">
          <mat-icon>{{ pin() ? 'radio_button_unchecked' : 'radio_button_checked' }}</mat-icon>{{ 'tournaments.live.pin.none' | translate }}
        </button>
        @for (o of options(); track o.id) {
          <button mat-menu-item role="menuitemradio" [attr.aria-checked]="o.id === currentId()" [disabled]="o.offline" (click)="choose(o)">
            <mat-icon>{{ o.id === currentId() ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>
            {{ o.name || ('analysis.engineBrowser' | translate) }}@if (o.tag) { <span class="pin-tag"> · {{ o.tag | translate }}</span> }@if (o.shared) { <span class="pin-tag"> · {{ 'tournaments.live.pin.shared' | translate }}</span> }
          </button>
        }
        @if (!loggedIn) {
          <button mat-menu-item type="button" class="pin-login" (click)="login()"><mat-icon>login</mat-icon>{{ 'tournaments.live.pin.loginForOwn' | translate }}</button>
        }
      </ng-template>
    </mat-menu>
  `,
  styles: [`
    :host { display: block; }
    .pin-head { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); }
    .pin-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .pin-depth { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
    /* Wie die Knöpfe im Kartenkopf: 40 px Tippziel, die Zeile bleibt niedrig */
    .pin-btn { flex: 0 0 auto; width: 40px; height: 40px; padding: 10px; margin: -10px -8px -10px auto; }
    .pin-btn mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .pin-btn.on { color: var(--rh-accent); }
    .pin-lines { list-style: none; margin: 4px 0 0; padding: 0; font-size: 0.8rem; line-height: 1.5; }
    .pin-lines li { display: flex; gap: 6px; min-width: 0; }
    .pin-eval { flex: 0 0 auto; min-width: 3.2em; text-align: center; border-radius: 3px; font-weight: 600; font-variant-numeric: tabular-nums;
      background: color-mix(in srgb, black 75%, white); color: white; }
    .pin-eval.white { background: white; color: black; box-shadow: inset 0 0 0 1px var(--mat-sys-outline); }
    .pin-san { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* Höhe der zwei Linien, damit der Wechsel Hinweis ↔ Linien nichts verschiebt */
    .pin-note { margin: 4px 0 0; min-height: 3em; font-size: 0.8rem; line-height: 1.5; color: var(--mat-sys-on-surface-variant); }
    .pin-tag { color: var(--mat-sys-on-surface-variant); }
  `],
})
export class LiveBoardPinComponent {
  readonly engines = inject(LiveBoardEnginesService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly locale = inject(LOCALE_ID);

  readonly board = input.required<PinnedBoard>();
  readonly pin = input.required<LivePin | null>();
  readonly target = input.required<LivePinTarget>();
  /** Großes Brett/Vollbild: Linien der Stellung am Brett, Züge klickbar (hängen sich als Variante an). */
  readonly study = input<LiveStudy | null>(null);
  /** Nur zeigen, ohne Engine-Wahl (kleines Brett; Vollbild — dort blieben Menüs unsichtbar). */
  readonly readonly = input(false);
  /** Kleines Brett: nur die beste Linie. */
  readonly small = input(false);
  readonly slots = computed(() => Array.from({ length: this.small() ? 1 : this.study()?.session.lineSlots() ?? PIN_LINES }, (_, i) => i));

  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  nodesText(n: number): string { return formatNodes(n, this.locale); }

  /** Kennung der gewählten Engine, wie sie jetzt angemeldet ist. */
  readonly currentId = computed(() => {
    const p = this.pin();
    return p ? this.engines.resolve(p)?.id ?? p.id : null;
  });
  /** Name der externen Engine; `null` = Browser. */
  readonly name = computed(() => {
    const p = this.pin();
    return !p || p.id === BROWSER_ENGINE ? null : this.engines.resolve(p)?.name ?? p.name;
  });
  readonly note = computed(() => {
    const s = this.board().status();
    return !this.board().lines().length && NOTES.includes(s) ? s : null;
  });
  readonly options = computed(() => {
    const usage = this.engines.usage();
    const own = this.pin()?.id;
    const others = (id: string) => (usage[id] ?? 0) - (own === id ? 1 : 0) > 0;
    const link = this.engines.linkOptions()[this.target().gameId];
    return [
      ...(link && isSharedPin(link) ? [{ id: link.id, name: link.name, tag: 'tournaments.live.pin.fromLink' as string | null, offline: false, shared: false }] : []),
      { id: BROWSER_ENGINE, name: '', tag: null as string | null, offline: false, shared: false },
      ...(this.engines.engines() ?? []).map(e => ({ id: e.id, name: e.name, tag: engineTagKey(e), offline: isEngineOffline(e), shared: others(e.id) })),
    ];
  });

  choose(o: LivePin | null): void { this.engines.setPin(this.target(), o && { id: o.id, name: o.name }); }

  login(): void { requireAccount(this.auth, this.router); }
}
