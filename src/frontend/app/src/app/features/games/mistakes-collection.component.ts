import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, forkJoin, from, of } from 'rxjs';
import { catchError, map, mergeMap, toArray } from 'rxjs/operators';
import { PreferencesService } from '../../core/preferences.service';
import { SnackbarService } from '../../core/snackbar.service';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { cardLang } from '../../shared/player-card/card-lang';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { gamesListQuery } from './games-list-view';
import { GamesService, SavedGame } from './games.service';
import { distinctClassifiers, filterByClassifiers, hasUnclassified, NO_CLASSIFIER } from './classifier.util';
import { Mistake } from './mistakes.util';
import { MistakesSession } from './mistakes-session';
import { MistakesTrainerComponent } from './mistakes-trainer.component';
import { MistakeJudgeService } from './mistake-judge.service';
import { byPlayedAt, classifierFromParam, classifierToParam, gameMistakes } from './mistakes-collection.util';

/** So viele Partien lädt die Seite gleichzeitig (Detail + Bewertungen je Partie). */
const LOAD_CONCURRENCY = 4;

/**
 * „Fehler aus Liga/Saison nachspielen" (0.748.0, Wunsch 2026-10-11: „bring mir alle Fehler aus einer Liga — Auswahl Liga
 * und/oder Saison"). Wählt die eigenen Partien nach den beiden Klassifizierern der Partienliste (Ligapartien: Liga +
 * Jahrgang), sammelt die offenen Fehler aller fertig analysierten und fragt sie auf EINEM Brett nacheinander ab — mit
 * demselben Trainer wie auf der Partieseite. Gefundenes und „nicht mehr zeigen" gehen je Partie an den Server, wie dort.
 */
@Component({
  selector: 'app-mistakes-collection',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Default,
  imports: [FormsModule, RouterLink, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatSelectModule, MatIconModule,
    MatProgressSpinnerModule,
    TranslatePipe, ChessBoardComponent, MistakesTrainerComponent, LoadErrorComponent, GoldIconComponent],
  template: `
    <div class="page" [class.training]="!!training()">
      <div class="header">
        <a mat-button routerLink="/games" [queryParams]="listQuery"><mat-icon>arrow_back</mat-icon> {{ 'games.title' | translate }}</a>
        <h1>{{ 'games.mistakes.collection.title' | translate }}</h1>
      </div>

      @if (loadError(); as err) {
        <!-- F2-006: Ladefehler nicht als „keine analysierten Partien“ zeigen. -->
        <app-load-error [error]="err" (retry)="load()" />
      } @else if (!games()) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (!training() && games()!.length === 0) {
        <div class="empty-state no-games">
          <app-gold-icon name="rook" />
          <p>{{ 'games.empty' | translate }}</p>
          <a mat-flat-button color="primary" routerLink="/games">{{ 'games.toMyGames' | translate }}</a>
        </div>
      } @else if (!training()) {
        <!-- Falz-Runde 16.10. (Handy 56 % bis „Starten“): Erklärsatz UNTER den Startknopf, die Auswahlzahl neben ihn,
             am Handy beide Auswahlfelder nebeneinander. -->
        <!-- UI-Sweep 2026-10-11 (d1-rk-mistakes-native-selects): Filter als Material-Felder (DESIGN 5.8), nicht nativ. -->
        <div class="filters">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter-field">
            <mat-label>{{ 'games.classifier.first' | translate }}</mat-label>
            <mat-select [(ngModel)]="filter1" name="filter1" class="filter1">
              <mat-option value="">{{ 'games.classifier.all' | translate }}</mat-option>
              @for (v of firstOptions(); track v) { <mat-option [value]="v">{{ v }}</mat-option> }
              @if (unclassified1()) { <mat-option [value]="none">{{ 'games.classifier.none' | translate }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter-field">
            <mat-label>{{ 'games.classifier.second' | translate }}</mat-label>
            <mat-select [(ngModel)]="filter2" name="filter2" class="filter2">
              <mat-option value="">{{ 'games.classifier.all' | translate }}</mat-option>
              @for (v of secondOptions(); track v) { <mat-option [value]="v">{{ v }}</mat-option> }
              @if (unclassified2()) { <mat-option [value]="none">{{ 'games.classifier.none' | translate }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-checkbox [(ngModel)]="includeSolved" name="includeSolved">{{ 'games.mistakes.collection.includeSolved' | translate }}</mat-checkbox>
        </div>
        <div class="start-row">
        @if (loadProgress(); as p) {
          <p class="loading"><mat-spinner diameter="18"></mat-spinner> {{ 'games.mistakes.collection.loading' | translate: p }}</p>
        } @else {
          <button mat-flat-button color="primary" class="start" [disabled]="analysed().length === 0" (click)="start()">
            <mat-icon>replay</mat-icon> {{ 'games.mistakes.collection.start' | translate }}
          </button>
        }
          <p class="count">{{ (selected().length === 1 ? 'games.mistakes.collection.selectionOne' : 'games.mistakes.collection.selection')
            | translate: { games: selected().length, analysed: analysed().length } }}</p>
        </div>
        @if (!loadProgress()) {
          <!-- UI-Sweep 2026-10-11 (d1-rk-mistakes-starten-ohne-grund): der Grund steht sichtbar unter dem gesperrten Knopf. -->
          @if (analysed().length === 0) {
            <p class="disabled-reason">{{ (selected().length === 0 ? 'games.mistakes.collection.noGames'
              : 'games.mistakes.collection.noneAnalysed') | translate }}</p>
          }
          @if (empty()) { <p class="empty-state">{{ 'games.mistakes.collection.none' | translate }}</p> }
        }
        <p class="hint">{{ 'games.mistakes.collection.hint' | translate }}</p>
      } @else {
        @let t = training()!;
        <div class="body">
          <div class="board-wrap">
            <app-chess-board [taskKey]="t.current()" [fen]="t.boardFen()" [lastMove]="t.lastMove()" [flipped]="t.flipped()"
                             [playable]="t.playable()" (userMove)="t.onMove($event)" />
          </div>
          <app-mistakes-trainer class="trainer" [session]="t" [analyzable]="false"
                                [showTitle]="false" (closed)="stop()" />
          <p class="source">{{ (t.bySide.white.length === 1 ? 'games.mistakes.collection.sourceSingle'
            : sessionGames() === 1 ? 'games.mistakes.collection.sourceOne' : 'games.mistakes.collection.source')
            | translate: { games: sessionGames(), mistakes: t.bySide.white.length } }}</p>
        </div>
      }
    </div>
  `,
  styles: [`
    .page { max-width: 720px; margin: 0 auto; padding: 12px 16px 32px; }
    .header { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
    .header h1 { margin: 0; font-size: 1.4rem; }
    .hint, .count, .empty-state, .source { color: color-mix(in srgb, var(--rh-ink) 75%, transparent); }
    .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 12px 0 8px; }
    .filter-field { min-width: 200px; }
    .disabled-reason { margin: 6px 0 0; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .start-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 8px 0 0; }
    .start-row .count, .start-row .loading { margin: 0; }
    .hint { margin: 16px 0 0; font-size: .9rem; }
    @media (max-width: 599.98px) { .filter-field { flex: 1 1 140px; min-width: 0; } }
    .loading { display: flex; align-items: center; gap: 8px; }
    .center { display: flex; justify-content: center; padding: 32px; }
    .body { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
    .board-wrap { width: 100%; max-width: 560px; margin: 0 auto; }
    .trainer { display: block; width: 100%; }
    .source { font-size: 0.8rem; margin: 0; }
    .page.training { max-width: min(var(--page-max-width), 96vw); }
    /* Training ab 900 px: Trainer neben dem Brett (wie die Partieseite, DESIGN 8.1), das Brett nie höher als das Fenster. */
    @media (min-width: 900px) {
      .body { display: grid; grid-template-columns: minmax(0, min(560px, max(300px, calc(100vh - 190px)))) minmax(320px, 1fr);
        grid-template-rows: auto 1fr; gap: 8px 16px; align-items: start; }
      .board-wrap { grid-row: 1 / span 2; margin: 0; }
      .trainer { max-width: 680px; }
    }
  `],
})
export class MistakesCollectionComponent implements OnInit {
  private readonly service = inject(GamesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly judge = inject(MistakeJudgeService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  readonly preferences = inject(PreferencesService);

  /** Zurück in die Lasche der Partienliste, aus der man kam. */
  readonly listQuery = gamesListQuery();
  readonly none = NO_CLASSIFIER;
  /** Die eigenen Partien (Liste ohne PGN); `null` = lädt noch. */
  readonly games = signal<SavedGame[] | null>(null);
  /** Laden der Partienliste gescheitert (F2-006). */
  readonly loadError = signal<unknown>(null);
  readonly filter1Sig = signal('');
  readonly filter2Sig = signal('');
  get filter1(): string { return this.filter1Sig(); }
  set filter1(v: string) { this.filter1Sig.set(v); this.empty.set(false); this.syncUrl(); }
  get filter2(): string { return this.filter2Sig(); }
  set filter2(v: string) { this.filter2Sig.set(v); this.empty.set(false); this.syncUrl(); }
  /** Auch schon selbst gefundene Fehler noch einmal abfragen (Vorgabe: nur offene). */
  includeSolved = false;

  readonly firstOptions = computed(() => distinctClassifiers(this.games() ?? [], 1));
  readonly secondOptions = computed(() => distinctClassifiers(this.games() ?? [], 2));
  readonly unclassified1 = computed(() => hasUnclassified(this.games() ?? [], 1));
  readonly unclassified2 = computed(() => hasUnclassified(this.games() ?? [], 2));
  readonly selected = computed(() => filterByClassifiers(this.games() ?? [], this.filter1Sig(), this.filter2Sig()));
  /** Nur Partien mit fertiger Analyse geben Aufgaben her. */
  readonly analysed = computed(() => this.selected().filter(g => g.analysis?.status === 'done'));

  readonly loadProgress = signal<{ done: number; total: number } | null>(null);
  /** Die Auswahl gab keinen offenen Fehler her. */
  readonly empty = signal(false);
  readonly training = signal<MistakesSession | null>(null);
  readonly sessionGames = signal(0);

  /** Je Partie: alle Aufgaben der eigenen Seite (für `total`) und was schon gemeldet ist. */
  private totals = new Map<number, number>();
  private reported = new Map<number, Set<number>>();
  private loadSub?: Subscription;

  /** Selbst Gefundenes sofort je Partie melden — die Sammlung hat kein „Ende", das man sicher erreicht. */
  private readonly reportEffect = effect(() => {
    const solved = this.training()?.solvedMistakes() ?? [];
    untracked(() => this.report(solved));
  });

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    this.filter1Sig.set(classifierFromParam(q?.get('c1')));
    this.filter2Sig.set(classifierFromParam(q?.get('c2')));
    this.load();
  }

  /** Partienliste holen — beim Start und über „Erneut versuchen“. */
  load(): void {
    this.loadError.set(null);
    this.games.set(null);
    this.service.list(500).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => this.games.set(list),
      error: (err: unknown) => this.loadError.set(err ?? true),
    });
  }

  start(): void {
    const games = [...this.analysed()].sort(byPlayedAt);
    if (!games.length) return;
    const includeSolved = this.includeSolved;
    const lang = cardLang(this.translate);
    this.empty.set(false);
    this.loadProgress.set({ done: 0, total: games.length });
    this.loadSub?.unsubscribe();
    this.loadSub = from(games).pipe(
      mergeMap(g => forkJoin({
        detail: this.service.get(g.id).pipe(catchError(() => of(null))),
        evals: this.service.evals(this.service.evalsUrl(g.id)).pipe(catchError(() => of(null))),
      }).pipe(map(({ detail, evals }) => {
        this.loadProgress.update(p => p ? { ...p, done: p.done + 1 } : p);
        return { g, r: detail ? gameMistakes(g, detail.pgn, detail.ownerSide, evals, includeSolved, lang) : { list: [], total: 0 } };
      })), LOAD_CONCURRENCY),
      toArray(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(results => {
      this.loadProgress.set(null);
      // Reihenfolge wie gespielt — mergeMap liefert in Ankunftsreihenfolge.
      const order = new Map(games.map((g, i) => [g.id, i]));
      results.sort((a, b) => order.get(a.g.id)! - order.get(b.g.id)!);
      this.totals = new Map(results.map(x => [x.g.id, x.r.total]));
      this.reported = new Map(results.map(x => [x.g.id, new Set(x.g.mistakes?.solvedPlies ?? [])]));
      const all: Mistake[] = results.flatMap(x => x.r.list);
      if (!all.length) { this.empty.set(true); return; }
      this.sessionGames.set(results.filter(x => x.r.list.length > 0).length);
      // Alle Aufgaben stehen auf der „weißen" Liste; das Brett dreht sich je Aufgabe nach dem Ziehenden (MistakesSession.flipped).
      this.training.set(new MistakesSession({ white: all, black: [] }, 'white',
        (m, fen) => this.judge.judge(m, fen), m => this.dismiss(m)));
    });
  }

  stop(): void {
    this.training.set(null);
    // Liste neu holen: Fortschritt und Ausgeblendetes stehen jetzt anders.
    this.service.list(500).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: list => this.games.set(list) });
  }

  private dismiss(m: Mistake): void {
    if (m.gameId == null) return;
    this.service.dismissMistake(m.gameId, m.ply, true, this.totals.get(m.gameId) ?? 0)
      // Nutzeraktion: ein Fehlschlag wird gemeldet (F2-008) — sonst käme der Fehler beim nächsten Durchgang still wieder.
      .subscribe({ error: () => this.snackbar.warn(this.translate.instant('games.mistakes.dismissFailed')) });
  }

  private report(solved: readonly Mistake[]): void {
    const neu = new Map<number, number[]>();
    for (const m of solved) {
      if (m.gameId == null || this.reported.get(m.gameId)?.has(m.ply)) continue;
      neu.set(m.gameId, [...(neu.get(m.gameId) ?? []), m.ply]);
    }
    for (const [gameId, plies] of neu) {
      const seen = this.reported.get(gameId) ?? new Set<number>();
      plies.forEach(p => seen.add(p));
      this.reported.set(gameId, seen);
      this.service.recordMistakes(gameId, this.totals.get(gameId) ?? plies.length, plies)
        .subscribe({ error: () => plies.forEach(p => seen.delete(p)) });
    }
  }

  /** Auswahl in der Adresse, damit ein Lesezeichen „Landesliga 2026/27" wieder dahin führt. */
  private syncUrl(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { c1: classifierToParam(this.filter1Sig()), c2: classifierToParam(this.filter2Sig()) },
    });
  }
}
