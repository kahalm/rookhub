import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { DEFAULT_POSITION } from 'chess.js';
import { Observable, catchError, debounceTime, distinctUntilChanged, map, of, startWith, switchMap } from 'rxjs';
import { normalizeFen } from '../repertoire/position-filter.util';
import { GuessPositionCount, OpeningTreeService } from './opening-tree.service';

/** So lange ruht die Abfrage nach einem Stellungswechsel — wer mit den Pfeiltasten durch eine Partie läuft, fragt nicht
 *  jede Zwischenstellung ab. */
const DEBOUNCE_MS = 400;
const CACHE_MAX = 300;

type State = { key: string; count: GuessPositionCount | null; loading: boolean };

/**
 * „Zug raten" an einer Stellung (1.136.0): wie viele Punktepartie-Partien gehen durch diese Stellung — sofort spielbar
 * und im Rohbestand —, und ein Sprung nach `/guess?fen=…`, wo der Stellungsfilter gleich an dieser Stellung aufgeht.
 * Gezählt wird über den Stellungsschlüssel (Zugumstellungen eingeschlossen). Auf dem Analysebrett im Kopf des
 * Eröffnungs-Explorers, auch wenn der zugeklappt ist; in der Grundstellung unsichtbar (dort ist es die ganze Liste).
 */
@Component({
  selector: 'app-guess-position-link',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink, MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @if (visible()) {
      @let c = state().count;
      @if (c && c.playable === 0 && c.library === 0) {
        <p class="none"><mat-icon>track_changes</mat-icon> {{ 'guess.jump.none' | translate }}</p>
      } @else {
        <div class="jump">
          <a mat-stroked-button routerLink="/guess" [queryParams]="params()" class="go">
            <mat-icon>track_changes</mat-icon> {{ 'guess.jump.label' | translate }}
          </a>
          @if (c) {
            <span class="counts rh-dots">
              <span>{{ 'guess.jump.playable' | translate:{ count: (c.playable | number) } }}</span>
              <span>{{ 'guess.jump.library' | translate:{ count: (c.library | number) } }}</span>
            </span>
          }
        </div>
      }
    }
  `,
  styles: [`
    :host { display: block; }
    .jump { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; margin: 6px 0 2px; }
    .counts { font-size: 12px; color: var(--mat-sys-on-surface-variant); }
    .none { display: flex; align-items: center; gap: 6px; margin: 6px 0 2px; font-size: 12px;
      color: var(--mat-sys-on-surface-variant); }
    .none mat-icon { font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class GuessPositionLinkComponent {
  /** Volle FEN der angesehenen Stellung. */
  readonly fen = input.required<string>();

  private readonly tree = inject(OpeningTreeService);
  private readonly cache = new Map<string, GuessPositionCount>();

  private readonly key = computed(() => normalizeFen(this.fen() ?? ''));
  readonly visible = computed(() => !!this.fen() && this.key() !== normalizeFen(DEFAULT_POSITION));

  readonly state = toSignal(toObservable(this.key).pipe(
    distinctUntilChanged(),
    switchMap(key => this.load(key)),
  ), { initialValue: { key: '', count: null, loading: false } as State });

  /** Ohne Spielbares, aber mit Treffern im Rohbestand öffnet der Filter gleich mit „Alle“. */
  readonly params = computed(() => {
    const c = this.state().count;
    return { fen: this.fen(), scope: c && c.playable === 0 && c.library > 0 ? 'all' : null };
  });

  private load(key: string): Observable<State> {
    if (!key || key === normalizeFen(DEFAULT_POSITION)) return of({ key, count: null, loading: false });
    const hit = this.cache.get(key);
    if (hit) return of({ key, count: hit, loading: false });
    const fen = this.fen();
    return of(null).pipe(
      debounceTime(DEBOUNCE_MS),
      switchMap(() => this.tree.count(fen)),
      map(count => {
        if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, count);
        return { key, count, loading: false } as State;
      }),
      // Hintergrund-Abfrage: ohne Antwort bleibt der Sprung ohne Zahlen stehen (er funktioniert trotzdem).
      catchError(() => of({ key, count: null, loading: false } as State)),
      startWith({ key, count: null, loading: true } as State),
    );
  }
}
