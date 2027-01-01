import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injectable, Injector, NgZone, OnInit, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { ConfirmService } from '@rh/shared/confirm-dialog/confirm-dialog.component';
import { Router } from '@angular/router';
import { TreeFilter } from '@lh/core/league.models';
import { HandoffService } from '@rh/core/handoff.service';
import { localStore, readJson, readRaw, writeJson, writeRaw } from '@rh/core/local-json-store';
import { readChapterColorOverrides } from '@rh/shared/repertoire/repertoire-color.util';
import { PLAYER_CARD_API } from './player-card-api';
import { cardCount, cardDate, cardLang } from './card-lang';
import { Deviations, deviationText } from './training-lines';
import { spokenNotation } from '../chess/san-notation';
import { ChapterColorOverrides, TRAINING_LINES_ALL, TRAINING_LINES_KEY, TRAINING_LINES_STEPS, TRAINING_LINES_TAKE_KEY, TrainingLine, TrainingRepertoireResult, chessableInfo, deviationLabel, plyLabel, TrainingLines, lineText, matchedUntil, percent, trainingFilterParams,
  nextTrainingLinesStep, trainingLinesTake, trainingRepertoireName } from './training-lines';

/** Was eine Abfrage will: Repertoire (null = alle markierten) und MEINE Farbe (null = der Server wählt die mit den meisten Linien). */
interface Want { repertoire: number | null; color: 'w' | 'b' | null }

/** Zuletzt aus dem Abschnitt heraus geöffnetes Training: mit „Zurück“ steht er wieder offen, mit derselben Auswahl. */
@Injectable({ providedIn: 'root' })
export class TrainingLinesReturn {
  to: { key: string; want: Want } | null = null;
}

/**
 * Abschnitt „Trainingslinien" der Spielerkarte (Wunsch 2026-10-07): die Linien eines eigenen Repertoires (nur „Für RepCheck
 * und Vorbereitung verwenden"), gereiht danach, wie wahrscheinlich DIESER Gegner sie aufs Brett bringt — gemessen an seinen
 * Partien (Filter der Karte). Je Linie „Trainieren" (Trainer der Haupt-App mit `?line=`), dazu „Alle in dieser Reihenfolge
 * trainieren" (`?opponent=`: der Trainer holt dieselben Linien und sortiert danach). Von LeagueHub aus per Einmal-Code
 * hinüber (`HandoffService.jumpToRookHub`). Nur angemeldet und nie über einen Teilen-Link — das entscheidet die Karte.
 * Texte über `t()`: in der Sprache der Oberfläche (LeagueHub stellt `de` ein); ohne Sprache (Specs) deutsch aus `GERMAN`.
 */
@Component({
  selector: 'lh-training-lines',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="btn-sec tl-toggle" [attr.aria-expanded]="open()" (click)="toggle()">
      {{ open() ? t('playerCard.lines.close') : t('playerCard.lines.against', { who: who() }) }}</button>
    @if (open()) {
      <section class="tl" [attr.aria-label]="t('playerCard.lines.title')">
        <h3>{{ t('playerCard.lines.title') }} <span class="muted small">{{ t('playerCard.lines.sub') }}</span></h3>
        @if (data(); as d) {
          @if (!d.repertoires.length) {
            <p class="muted small">{{ t('playerCard.lines.noRepertoire') }}</p>
          } @else {
            <div class="tl-pick">
              <!-- Vorgabe: alle markierten Repertoires der Farbe in EINER Reihung (Wunsch 2026-10-07); die Farbe ist die Wahl -->
              @if (d.colors.length > 1) {
                <!-- aus Sicht des Gegners (Wunsch 2026-10-10: „er spielt Weiß" gewählt und Weiß-Linien bekommen) — intern bleibt color = MEINE Farbe -->
                <div class="seg tl-color" role="group" [attr.aria-label]="t('whoHasWhich')">
                  @for (c of opponentFirst(d.colors); track c) {
                    <button type="button" [attr.aria-pressed]="d.color === c" [disabled]="loading()" (click)="pickColor(c)">
                      {{ t(c === 'b' ? 'heHasWhite' : 'heHasBlack') }}</button>
                  }
                </div>
              }
              <label>{{ t('playerCard.lines.repertoire') }}
                <select class="tl-rep" (change)="pickRepertoire($any($event.target).value)" [disabled]="loading()">
                  <option value="" [selected]="d.repertoire === null">{{ t('allMarked') }}</option>
                  @for (r of d.repertoires; track r.id) { <option [value]="r.id" [selected]="r.id === d.repertoire">{{ r.name }}</option> }
                </select>
              </label>
              <!-- Wunsch 2026-11-25: wie viele Linien man bekommt (je Gerät gemerkt); gilt auch fürs Trainings-Repertoire -->
              <label>{{ t('playerCard.lines.count') }}
                <select class="tl-take" (change)="pickTake($any($event.target).value)" [disabled]="loading()">
                  @for (n of steps; track n) { <option [value]="n" [selected]="n === take()">{{ stepLabel(n) }}</option> }
                </select>
              </label>
            </div>
            <p class="muted small tl-basis" role="status">
              @if (d.color) { {{ t(d.color === 'w' ? (d.games === 1 ? 'playerCard.lines.basisWhiteOne' : 'playerCard.lines.basisWhite')
                : (d.games === 1 ? 'playerCard.lines.basisBlackOne' : 'playerCard.lines.basisBlack'), { n: d.games, who: who() }) }} }
              @if (loading()) { {{ t('playerCard.lines.loading') }} }
            </p>
            @if (wanted(); as w) {
              @if (d.color && d.color !== w && !d.colors.includes(w) && !loading()) {
                <!-- die Begegnung sagt eine Farbe, für die es keine markierten Linien gibt: nicht still die andere zeigen -->
                <p class="small tl-estimate tl-incomplete tl-other" role="note">{{ t(w === 'w' ? 'noLinesWhite' : 'noLinesBlack') }}</p>
              }
            }
            @if (estimated(d)) {
              <!-- Lücken geschätzt (2026-10-07): Lichess-Partien von Spielern seiner Stärke -->
              <p class="small tl-estimate" role="note">{{ t(d.games === 0 ? 'headerNone' : d.games < 20 ? 'headerFew' : 'headerGaps', { who: who(), n: d.games, band: d.lichessBand }) }}</p>
            }
            @if (d.explorerRunning) {
              <!-- 0.725.2: der Server rechnet im Hintergrund weiter, die Seite fragt alle 3 s nach -->
              <p class="small tl-estimate tl-running" role="status">{{ t('running', { n: d.explorerPending ?? 0, total: pendingStart() }) }}
                <progress class="tl-progress" [max]="pendingStart() || 1" [value]="pendingStart() - (d.explorerPending ?? 0)"></progress>
              </p>
            } @else if (d.explorerIncomplete) {
              <!-- Rückfall (z. B. nach dem Zeitlimit der Fortsetzung): selbst weiter rechnen lassen -->
              <p class="small tl-estimate tl-incomplete" role="status">{{ t('incomplete', { n: d.explorerPending ?? 0 }) }}
                <button type="button" class="btn-sec tl-continue" [disabled]="loading()" (click)="continueEstimate(d)">{{ t('continue') }}</button>
              </p>
            }
            @if (d.lines.length) {
              @if (partial(); as p) {
                <!-- 1.050.0: vor „Trainings-Repertoire anlegen" deutlich, wenn nicht alle seine Partien zählen -->
                <p class="small tl-scope-partial" role="note">{{ t('playerCard.lines.partial', p) }}</p>
              }
              <div class="tl-actions">
                @if (canCreate) {
                  <button type="button" class="btn-pri tl-create" [disabled]="busy() || stale()" [title]="t('hint')" (click)="createRepertoire(d)">
                    {{ creating() ? t('busy') : t('button', { side: side(d) }) }}</button>
                }
                @if (d.repertoire !== null) {
                  <button type="button" class="btn-sec tl-all" [disabled]="busy()" (click)="trainAll(d)">{{ t('playerCard.lines.trainAll') }}</button>
                }
                @if (deviations(); as dv) {
                  @if (dv.total > 0) {
                    <!-- 0.892.0: wo er dein Repertoire verlassen hat — durchspielen, beste Antwort finden, dann gegen Maia -->
                    <button type="button" class="btn-sec tl-deviations" [disabled]="busy()" [title]="t('deviationsHint')"
                            (click)="trainDeviations(d)">{{ t('deviationsButton', { n: dv.total }) }}</button>
                  }
                }
              </div>
              @if (deviations(); as dv) {
                @if (dv.deviations.length) {
                  <details class="tl-dev-list">
                    <summary class="small">{{ t('deviationsList', { n: dv.total }) }}</summary>
                    <ol class="small">
                      @for (x of dv.deviations; track $index) {
                        <li>{{ devText(x) }}</li>
                      }
                    </ol>
                  </details>
                }
              }
              @if (d.repertoire === null) { <p class="muted small tl-all-hint">{{ t('trainAllHint') }}</p> }
              @if (createNote(); as n) { <p class="small" [class.err]="n.err" role="status">{{ n.text }}</p> }
              @if (d.skippedAlternatives) {
                <p class="muted small tl-skipped">{{ t('skippedAlternatives', { n: d.skippedAlternatives }) }}</p>
              }
              @if (d.excludedFirstMove) {
                <p class="muted small tl-excluded">{{ t('excludedFirstMove', { n: d.excludedFirstMove }) }}</p>
              }
              <ol class="tl-list">
                @for (l of d.lines; track l.key) {
                  <li [class.never]="l.neverReached">
                    <div class="tl-line">
                      <span class="tl-moves">{{ text(l) }}</span>
                      <span class="muted small tl-chapter">{{ origin(d, l) }}</span>
                      @if (l.transposedFrom != null) {
                        <span class="tl-tag tl-transposed" [title]="t('transposedTip')">{{ t('transposed') }}</span>
                      }
                      @if (l.chessableUrl) {
                        <a class="tl-tag tl-chessable" [href]="l.chessableUrl" target="_blank" rel="noopener"
                           [title]="chessableTip(l)">{{ chessableLabel(l) }}</a>
                      }
                      @if (l.source === 'lichess') {
                        <span class="tl-tag" [title]="t('estimatedTip', { band: d.lichessBand })">{{ t('estimated') }}</span>
                      } @else if (l.source === 'mixed' && l.lichessFrom !== null) {
                        <span class="tl-tag">{{ t('estimatedFrom', { move: from(l), band: d.lichessBand }) }}</span>
                      } @else if (l.source === 'deviates') {
                        <span class="tl-tag tl-tag-warn tl-deviates">{{ t(l.deviationGames === 1 ? 'deviatesOne' : 'deviatesMany',
                          { move: deviation(l), n: l.deviationGames }) }}</span>
                      } @else if (l.pending) {
                        <span class="tl-tag tl-tag-warn">{{ t('pending') }}</span>
                      }
                    </div>
                    <div class="tl-stats">
                      @if (l.source === 'deviates') {
                        <span class="tl-p tl-partial" [title]="t('deviatesTip')">{{ l.probability ? '≈ ' + pct(l.probability) : '–' }}</span>
                      } @else if (l.source !== 'none') {
                        <span class="tl-p" [title]="t('playerCard.lines.probTitle', { who: who() })">{{ pct(l.probability) }}</span>
                        @if (l.ownMoves) {
                          <span class="muted small">{{ reachedText(l.reached, l.lastYear) }}</span>
                        }
                      } @else if (l.neverReached) {
                        <span class="tl-p muted">{{ t('playerCard.lines.neverReached') }}</span>
                        @if (l.reached) { <span class="muted small">{{ t(l.reached === 1 ? 'playerCard.lines.transpositionOne' : 'playerCard.lines.transposition', { n: l.reached }) }}</span> }
                      } @else if (l.missing > 0) {
                        <span class="tl-p tl-partial" [title]="t('playerCard.lines.untilTitle', { move: until(d, l) })">
                          {{ t('playerCard.lines.until', { move: until(d, l) }) }}</span>
                        <span class="muted small">{{ t(l.prefixReached === 1 ? 'playerCard.lines.prefixOne' : 'playerCard.lines.prefix',
                          { p: pct(l.prefixProbability), n: l.prefixReached }) }}</span>
                      } @else {
                        <span class="tl-p" [title]="t('playerCard.lines.probTitle', { who: who() })">{{ pct(l.probability) }}</span>
                        <span class="muted small">{{ reachedText(l.reached, l.lastYear) }}</span>
                      }
                      <button type="button" class="btn-sec tl-train" [disabled]="busy()" (click)="train(d, l)"
                              [attr.aria-label]="t('playerCard.lines.trainLine', { line: spokenText(l) })">{{ t('playerCard.lines.train') }}</button>
                    </div>
                  </li>
                }
              </ol>
              @if (d.more) {
                <p class="muted small tl-more">{{ t(d.more === 1 ? 'playerCard.lines.moreOne' : 'playerCard.lines.more', { n: d.more }) }}
                  @if (nextStep(); as n) {
                    <button type="button" class="btn-sec tl-more-btn" [disabled]="loading()" (click)="pickTake(n)">
                      {{ n >= d.lines.length + d.more ? t('playerCard.lines.showAll', { n: d.lines.length + d.more }) : t('playerCard.lines.showMore', { n }) }}</button>
                  }
                </p>
              }
            } @else if (!loading()) {
              <p class="muted small">{{ t('playerCard.lines.noLines') }}</p>
            }
          }
        } @else if (loading()) { <p class="muted small">{{ t('playerCard.lines.loadingLines') }}</p> }
        @if (error(); as e) { <p class="err small" role="alert">{{ t(e) }}</p> }
      </section>
    }
  `,
  styles: [`
    .tl-toggle { margin-top: .5rem; }
    .tl { margin-top: .75rem; }
    .tl-pick { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; }
    .tl-pick label { display: flex; gap: .5rem; align-items: center; min-width: 0; max-width: 100%; }
    .tl-pick select { min-width: 0; max-width: min(28rem, 100%); font: inherit;
      padding: .3rem var(--select-arrow-space, .4rem) .3rem .4rem; }
    .tl-basis { margin: .4rem 0; }
    .tl-more { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .75rem; margin: .5rem 0 0; }
    .tl-actions { margin: .4rem 0 .6rem; }
    .tl-list { list-style: none; margin: 0; padding: 0; }
    .tl-list li { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .25rem 1rem;
      padding: .4rem 0; border-top: 1px solid var(--line, #d9dfe7); }
    .tl-list li.never .tl-moves { opacity: .7; }
    .tl-line { flex: 1 1 16rem; min-width: 0; overflow-wrap: anywhere; }
    .tl-chapter { display: block; }
    .tl-stats { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .75rem; }
    .tl-p { font-weight: 600; min-width: 3.5rem; text-align: right; font-variant-numeric: tabular-nums; }
    .tl-partial { font-weight: 500; }
    .tl-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    .tl-tag { display: inline-block; margin-top: .15rem; padding: 0 .4rem; border-radius: .6rem; font-size: .75rem;
      border: 1px solid var(--line, #d9dfe7); color: var(--muted, #5a6878); }
    .tl-tag-warn { border-color: var(--rh-warn); color: var(--rh-warn); }
    .tl-estimate { margin: .2rem 0 .4rem; padding: .35rem .5rem; border-left: 3px solid var(--focus, #1c5fd4); }
    .tl-incomplete { border-left-color: var(--rh-warn); }
    .tl-scope-partial { margin: .2rem 0 .4rem; padding: .35rem .5rem; border-left: 3px solid var(--rh-warn); color: var(--rh-warn); font-weight: 500; }
    .tl-dev-list { margin: 0 0 .5rem; }
    .tl-dev-list ol { margin: .3rem 0 0; padding-left: 1.4rem; max-height: 14rem; overflow-y: auto; overflow-wrap: anywhere; }
  `],
})
export class TrainingLinesComponent implements OnInit {
  private readonly api = inject(PLAYER_CARD_API);
  private readonly router = inject(Router);
  private readonly returnState = inject(TrainingLinesReturn);
  private readonly handoff = inject(HandoffService);
  private readonly confirm = inject(ConfirmService);
  private readonly translate = inject(TranslateService, { optional: true });

  /** Womit die API den Gegner findet (Karte: `key` bzw. FIDE-ID). */
  readonly key = input.required<string>();
  /** Name des Gegners („Huber, Franz"). */
  readonly name = input<string>('');
  /** Der Filter der Karte — dieselben Partien wie Profil und Baum. */
  readonly filter = input<TreeFilter | null>(null);
  /** Die Farbe des GEGNERS in der Begegnung ('w'/'s', aus der Paarung); `null` = ohne Zusammenhang (Prep-Seite, Meldeliste). */
  readonly opponentColor = input<'w' | 's' | null>(null);
  /** Meine Farbe aus der Begegnung — das Gegenteil seiner; `null` = ohne Zusammenhang (dann wählt der Server). */
  readonly wanted = computed<'w' | 'b' | null>(() => this.opponentColor() === 'w' ? 'b' : this.opponentColor() === 's' ? 'w' : null);

  readonly open = signal(false);
  readonly data = signal<TrainingLines | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly creating = signal(false);
  readonly createNote = signal<{ text: string; err: boolean } | null>(null);
  /** Abweichungen für dieselbe Auswahl (0.892.0) — nur der Knopf mit Zahl und die aufklappbare Liste; `null` = (noch) keine. */
  readonly deviations = signal<Deviations | null>(null);
  private devSeq = 0;
  /** „Show me lines to train" anbieten: die API kann es (Spielervorbereitung, LeagueHub). */
  readonly canCreate = !!this.api.trainingRepertoire;
  /** Rechnet die Karte nur mit den jüngsten Partien? Dann `{ loaded, total, since }` für den Hinweis (Zahlen/Datum formatiert). */
  partial(): { loaded: string; total: string; since: string } | null {
    const p = this.api.partialScope?.();
    if (!p) return null;
    const nf = new Intl.NumberFormat(this.translate?.getCurrentLang() || 'de');
    return { loaded: nf.format(p.loaded), total: nf.format(p.total), since: p.since ? cardDate(p.since, this.lang) : '?' };
  }
  readonly who = computed(() => (this.name() || '').split(',')[0].trim() || this.t('playerCard.lines.thisOpponent'));
  private seq = 0;
  /** Gegner und Filter, für die die Liste gilt bzw. zuletzt geladen wird. */
  private readonly selection = computed(() => `${this.key()}|${JSON.stringify(this.filter())}`);
  private readonly loadedFor = signal('');
  private requestedFor = '';
  /** Die gezeigten Linien gehören noch zum vorigen Filter: bis zum Nachladen kein Trainings-Repertoire anlegen. */
  readonly stale = computed(() => this.loadedFor() !== this.selection());

  constructor() {
    // Offen und der Filter der Karte (oder der Gegner) ändert sich: Profil und Baum rechnen neu, die Linien auch.
    effect(() => {
      const want = this.selection();
      untracked(() => {
        if (!this.open() || want === this.requestedFor) return;
        this.clearAuto();
        this.pendingStart.set(0);
        void this.load({ repertoire: this.data()?.repertoire ?? null, color: this.data()?.color ?? this.wanted() });
      });
    });
  }

  ngOnInit(): void {
    const back = this.returnState.to;
    this.returnState.to = null;
    if (back?.key !== this.key()) return;
    this.open.set(true);
    void this.load(back.want);
  }

  /** Vor dem Sprung in den Trainer (nur in derselben Oberfläche — sonst ist die Seite ohnehin neu). */
  private leave(d: TrainingLines, path: string[], queryParams: Record<string, string>): Promise<boolean> {
    this.returnState.to = { key: this.key(), want: { repertoire: d.repertoire, color: d.color } };
    return this.router.navigate(path, { queryParams });
  }

  /** Wählbare Linienzahlen; die letzte = „Alle“. */
  readonly steps = TRAINING_LINES_STEPS;
  readonly all = TRAINING_LINES_ALL;
  /** Gewählte Linienzahl (je Gerät gemerkt, Vorgabe 50) — geht als `take` an Abfrage und Trainings-Repertoire. */
  readonly take = signal(trainingLinesTake(readRaw(localStore(), TRAINING_LINES_TAKE_KEY)));
  /** Nächste Stufe für „Mehr zeigen“ (`null` = schon alle). */
  readonly nextStep = computed(() => nextTrainingLinesStep(this.take()));
  readonly stepLabel = (n: number) => n === TRAINING_LINES_ALL ? this.t('playerCard.lines.countAll') : String(n);

  /** Sprache für Züge und Prozent: die der Oberfläche, LeagueHub/ohne Sprache deutsch (e1-rk-prep-card-german). */
  private get lang(): string { return cardLang(this.translate); }
  readonly text = (l: TrainingLine) => lineText(l.moves, l.start, this.lang);
  /** Für das `aria-label`: Buchstaben statt Figurensymbole. */
  readonly spokenText = (l: TrainingLine) => lineText(l.moves, l.start, this.lang, spokenNotation());
  readonly until = (d: TrainingLines, l: TrainingLine) => matchedUntil(l, d.color ?? 'w', this.lang) ?? '?';
  /** Gibt es geschätzte Linien? */
  readonly estimated = (d: TrainingLines) => !!d.lichessBand && d.lines.some(l => l.source === 'lichess' || l.source === 'mixed');
  readonly deviation = (l: TrainingLine) => deviationLabel(l, this.lang);
  /** Chessable-Link: „Chessable · Stufe 5" bzw. „Chessable"; Titel mit Datum des letzten Trainings. */
  readonly chessableLabel = (l: TrainingLine) =>
    l.chessableLevel != null ? this.t('chessableLevel', { level: l.chessableLevel }) : this.t('chessable');
  readonly chessableTip = (l: TrainingLine) => {
    const info = chessableInfo(l, iso => cardDate(iso.replace(/-/g, '.'), this.lang));
    return info.kind === 'trained' ? this.t('chessableTrained', { date: info.date, level: info.level ?? '–' })
      : info.kind === 'level' ? this.t('chessableLevelOnly', { level: info.level }) : this.t('chessableNever');
  };
  readonly from = (l: TrainingLine) => l.lichessFrom === null ? '' : plyLabel(l.moves, l.start, l.lichessFrom, this.lang);
  /** „6 Partien, zuletzt 2025". */
  reachedText(n: number, lastYear: number | null): string {
    const games = this.t(n === 1 ? 'playerCard.lines.gamesOne' : 'playerCard.lines.games', { n });
    return lastYear ? games + this.t('playerCard.lines.lastYear', { year: lastYear }) : games;
  }

  /** „3…a6 statt 3…Sf6 — 7× gespielt" (Liste unter dem Knopf). */
  devText(x: Deviations['deviations'][number]): string {
    const { move, instead } = deviationText(x, this.lang);
    return this.t(x.games === 1 ? 'deviationItemOne' : 'deviationItem', { move, instead, n: x.games });
  }

  /** Abweichungen derselben Auswahl nachladen (still: ohne sie fehlt nur der Knopf). */
  private async loadDeviations(d: TrainingLines): Promise<void> {
    const fetch = this.api.deviations;
    if (!fetch || !d.repertoires.length) { this.deviations.set(null); return; }
    const my = ++this.devSeq;
    try {
      const r = await fetch.call(this.api, this.key(), {
        repertoire: d.repertoire, color: d.color, filter: this.filter(),
        chapterColors: this.overrides(d.repertoire, d.repertoires.map(x => x.id)),
      });
      if (my === this.devSeq) this.deviations.set(r);
    } catch {
      if (my === this.devSeq) this.deviations.set(null);
    }
  }

  /** „Abweichungen trainieren": eigene Seite der Haupt-App (`/repertoires/deviations?deviations=…`), Farbe, Auswahl und Filter. */
  async trainDeviations(d: TrainingLines): Promise<void> {
    const opp = this.api.trainerParams?.(this.key()) ?? { opponent: `league:${this.key()}` };
    const { opponent, ...rest } = opp;
    const chapterColors = this.overrides(d.repertoire, d.repertoires.map(x => x.id));
    const params: Record<string, string> = {
      deviations: opponent, ...rest,
      ...(d.color ? { color: d.color } : {}),
      ...(d.repertoire !== null ? { repertoire: String(d.repertoire) } : {}),
      // dieselben Kapitelfarben wie die Karte (Hotfix 0.893.1) — sonst rechnet die Seite womöglich eine andere Farbe
      ...(chapterColors ? { chapterColors: JSON.stringify(chapterColors) } : {}),
      ...(this.name() ? { name: this.who() } : {}),
      ...trainingFilterParams(this.filter()),
    };
    const path = 'repertoires/deviations';
    this.busy.set(true);
    try {
      if (this.handoff.rookHubUrl) await this.handoff.jumpToRookHub(`${path}?${new URLSearchParams(params).toString()}`);
      else await this.leave(d, ['/' + path], params);
    } finally {
      this.busy.set(false);
    }
  }

  /** Woher die Linie stammt: bei „Alle markierten" Repertoire · Kapitel, sonst das Kapitel. */
  readonly origin = (d: TrainingLines, l: TrainingLine) =>
    [d.repertoire === null ? l.repertoireName : '', l.chapter].filter(x => !!x).join(' · ');

  /** Texte des Abschnitts: in der Sprache der Oberfläche (en/de/hr/hu; LeagueHub stellt `de` ein), ohne Sprache deutsch.
   *  Ein Schlüssel ohne Punkt gehört zu `prep.trainingRepertoire.*` (Knopf „Show me lines to train"), sonst voller Schlüssel. */
  t(key: string, params: Record<string, unknown> = {}): string {
    const name = trainingRepertoireName(this.name());
    // „(bis zu n) Linien“ im Hinweis des Anlegen-Knopfs: die gewählte Zahl, bei „Alle“ bzw. weniger Linien so viele, wie es gibt
    const total = this.data()?.total;
    const all: Record<string, unknown> = { name, max: total != null ? Math.min(this.take(), total) : this.take(), ...params };
    for (const k of ['n', 'total', 'max', 'lines']) if (typeof all[k] === 'number') all[k] = cardCount(all[k] as number, this.lang);
    const full = key.includes('.') ? key : `prep.trainingRepertoire.${key}`;
    if (this.translate?.getCurrentLang()) {
      const v = this.translate.instant(full, all);
      if (v && v !== full) return v;
    }
    return GERMAN[key]?.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(all[k] ?? '')) ?? key;
  }

  /** „Abbrechen" wie überall (common.cancel); in LeagueHub ohne Sprache deutsch. */
  private cancelLabel(): string {
    return this.translate?.getCurrentLang() ? this.translate.instant('common.cancel') : 'Abbrechen';
  }

  /** „Show me lines to train": Repertoire „Prep: … Jahr" anlegen (gleichnamiges wird nach Rückfrage ersetzt) und öffnen. */
  async createRepertoire(d: TrainingLines): Promise<void> {
    const create = this.api.trainingRepertoire;
    if (!create || !d.repertoires.length) return;
    this.busy.set(true);
    this.creating.set(true);
    this.createNote.set(null);
    const query = {
      repertoire: d.repertoire, color: d.color, filter: this.filter(), take: this.take(),
      chapterColors: this.overrides(d.repertoire, d.repertoires.map(r => r.id)),
    };
    try {
      // Erst ohne Ersetzen: gibt es noch kein „Prep: …", legt der Server gleich an — keine Rückfrage (Wunsch 2026-10-08).
      let r: TrainingRepertoireResult;
      try {
        r = await create.call(this.api, this.key(), query, false);
      } catch (e) {
        const err = (e as { status?: number; error?: { reason?: string; name?: string } });
        if (err?.status !== 409 || err.error?.reason !== 'exists') throw e;
        // Es gibt schon eins: jetzt fragen, und nur bei „Ersetzen" denselben Aufruf mit replace
        const ok = await firstValueFrom(this.confirm.ask(this.t('replaceConfirm', { name: err.error.name ?? trainingRepertoireName(this.name()), side: this.side(d) }),
          undefined, { confirm: this.t('replace'), cancel: this.cancelLabel() }));
        if (!ok) return;
        r = await create.call(this.api, this.key(), query, true);
      }
      this.createNote.set({ text: this.t('done', { name: r.name, lines: r.lines }), err: false });
      // Die Kapitel des neuen Repertoires trainieren mit der Farbe von hier (die Auto-Erkennung könnte an einer Auswahl kippen).
      const params: Record<string, string> = d.color ? { trainColor: d.color } : {};
      if (this.handoff.rookHubUrl) await this.handoff.jumpToRookHub(`repertoires/${r.id}?${new URLSearchParams(params).toString()}`);
      else await this.leave(d, ['/repertoires', String(r.id)], params);
    } catch (e) {
      // die Quelle heißt selbst wie das Ziel: der Server schützt sie (400 sameRepertoire)
      const same = (e as { error?: { reason?: string } })?.error?.reason === 'sameRepertoire';
      this.createNote.set({ text: this.t(same ? 'sameRepertoire' : 'failed'), err: true });
    } finally {
      this.creating.set(false);
      this.busy.set(false);
    }
  }
  readonly pct = (p: number) => percent(p, this.lang);

  /** „ich mit Weiß"/„ich mit Schwarz" für Knopf und Rückfrage — wer anlegt, sieht die Farbe. */
  readonly side = (d: TrainingLines) => d.color ? this.t(d.color === 'w' ? 'asWhite' : 'asBlack') : '';
  /** Umschalter: zuerst „Gegner hat Weiß" (= meine Farbe Schwarz), dann „Gegner hat Schwarz". */
  readonly opponentFirst = (colors: readonly ('w' | 'b')[]) => [...colors].sort((a, b) => (a === 'b' ? 0 : 1) - (b === 'b' ? 0 : 1));

  /** Solange der Server im Hintergrund rechnet (<c>explorerRunning</c>), alle 3 s nachfragen — ohne Rundenlimit. */
  static readonly PollMs = 3000;
  /** Offene Stellungen beim ersten „läuft" dieser Abfrage — für den Fortschritt. */
  readonly pendingStart = signal(0);
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly destroyRef = inject(DestroyRef);
  private readonly zone = inject(NgZone);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly stopAuto = this.destroyRef.onDestroy(() => this.clearAuto());

  private clearAuto(): void {
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = null;
  }

  /** „Weiter rechnen": dieselbe Abfrage noch einmal — der Server kommt mit den inzwischen gespeicherten Stellungen weiter. */
  continueEstimate(d: TrainingLines): void {
    this.clearAuto();
    void this.load({ repertoire: d.repertoire, color: d.color });
  }

  toggle(): void {
    this.clearAuto();
    this.pendingStart.set(0);
    this.open.update(o => !o);
    if (this.open()) {
      if (this.stale()) void this.load({ repertoire: this.rememberedRepertoire(), color: this.wanted() });
      afterNextRender(() => this.reveal(), { injector: this.injector });
    }
  }

  /** Der Knopf steht oben in der Karte, der Abschnitt unter dem Eröffnungsbaum: ist der offen, läge er sonst unter dem Rand. */
  private reveal(): void {
    const section = this.host.nativeElement.querySelector('.tl');
    if (section && section.getBoundingClientRect().top > window.innerHeight * 0.75) section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /** Filter: '' = alle markierten (Vorgabe), sonst ein Repertoire. Die Farbe bleibt, wenn es sie dort gibt. */
  pickRepertoire(value: string): void {
    this.clearAuto();
    this.pendingStart.set(0);
    const id = Number(value) || null;
    void this.load({ repertoire: id, color: this.data()?.color ?? null });
  }

  /** Linienzahl wählen (Auswahl oder „Mehr zeigen“): merken (nur Bequemlichkeit, scheitert still) und mit der Auswahl neu laden. */
  pickTake(value: string | number): void {
    const n = trainingLinesTake(value);
    this.take.set(n);
    writeRaw(localStore(), TRAINING_LINES_TAKE_KEY, String(n));
    this.clearAuto();
    this.pendingStart.set(0);
    void this.load({ repertoire: this.data()?.repertoire ?? null, color: this.data()?.color ?? null });
  }

  pickColor(c: 'w' | 'b'): void {
    this.clearAuto();
    this.pendingStart.set(0);
    void this.load({ repertoire: this.data()?.repertoire ?? null, color: c });
  }

  /** Nur das Repertoire wird gemerkt — die Farbe nicht (2026-10-10): die des letzten Gegners wäre beim nächsten still falsch.
   *  Die Vorgabe kommt aus der Begegnung (`opponentColor`), sonst wählt der Server die Farbe mit den meisten Linien. */
  private rememberedRepertoire(): number | null {
    const r = readJson<{ repertoire?: unknown }>(localStore(), TRAINING_LINES_KEY);
    return typeof r?.repertoire === 'number' ? r.repertoire : null;
  }

  private async load(want: Want, retried = false): Promise<void> {
    const fetch = this.api.trainingLines;
    if (!fetch) return;
    const my = ++this.seq;
    this.loading.set(true);
    this.error.set(null);
    const key = this.key(), filter = this.filter(), selection = this.requestedFor = this.selection();
    try {
      const d = await fetch.call(this.api, key, {
        repertoire: want.repertoire, color: want.color, filter, take: this.take(),
        chapterColors: this.overrides(want.repertoire, this.data()?.repertoires.map(r => r.id) ?? []),
      });
      if (my !== this.seq) return;
      // Erste Abfrage über alle markierten: die Ids kennt die Seite erst jetzt — gibt es eigene Kapitelfarben, einmal mit ihnen.
      if (want.repertoire === null && !this.data() && !retried
          && Object.keys(this.overrides(null, d.repertoires.map(r => r.id)) ?? {}).length) {
        this.data.set(d);
        void this.load({ repertoire: null, color: d.color }, true);
        return;
      }
      this.data.set(d);
      this.loadedFor.set(selection);
      if (!d.explorerRunning) void this.loadDeviations(d);
      // rechnet der Server noch: in 3 s wieder fragen (bis er fertig ist oder die Seite zu)
      this.clearAuto();
      if (d.explorerRunning) this.pendingStart.update(v => Math.max(v, d.explorerPending ?? 0));
      else this.pendingStart.set(0);
      if (d.explorerRunning && this.open()) {
        // außerhalb der Zone: der Wecker soll niemanden „warten lassen" (Stabilität der Seite, Tests); die Signale zeichnen selbst
        this.autoTimer = this.zone.runOutsideAngular(() => setTimeout(() => {
          this.autoTimer = null;
          if (my === this.seq && this.open()) this.zone.run(() => void this.load({ repertoire: d.repertoire, color: d.color }));
        }, TrainingLinesComponent.PollMs));
      }
      // nur eine Bequemlichkeit — scheitert still (localStorage voll/gesperrt)
      writeJson(localStore(), TRAINING_LINES_KEY, { repertoire: d.repertoire });
    } catch (e) {
      if (my !== this.seq) return;
      // das gemerkte Repertoire gibt es nicht mehr (gelöscht, nicht mehr freigegeben): einmal ohne Vorgabe
      if (!retried && want.repertoire !== null && (e as { status?: number })?.status === 404) {
        void this.load({ repertoire: null, color: want.color }, true);
        return;
      }
      this.error.set('playerCard.lines.error');
    } finally {
      if (my === this.seq) this.loading.set(false);
    }
  }

  /** Eigene Kapitelfarben (Trainer, je Gerät): flach für ein gewähltes Repertoire, sonst je Repertoire; `null` = keine. */
  private overrides(repertoire: number | null, all: number[]): ChapterColorOverrides | null {
    if (repertoire !== null) {
      const flat = readChapterColorOverrides(repertoire);
      return Object.keys(flat).length ? flat : null;
    }
    const per: ChapterColorOverrides = {};
    for (const id of all) {
      const m = readChapterColorOverrides(id);
      if (Object.keys(m).length) per[String(id)] = m;
    }
    return Object.keys(per).length ? per : null;
  }

  /** Eine Linie im Trainer ihres Repertoires. */
  train(d: TrainingLines, l: TrainingLine): Promise<void> {
    return this.go(d, { line: l.key, chapter: l.chapter || null }, l.repertoireId);
  }

  /** Alle Linien dieses Repertoires und dieser Farbe, in der Reihenfolge nach diesem Gegner. */
  trainAll(d: TrainingLines): Promise<void> {
    return this.go(d, {});
  }

  private async go(d: TrainingLines, extra: Record<string, string | null>, repertoire = d.repertoire): Promise<void> {
    if (repertoire === null) return;
    const params: Record<string, string> = {
      ...this.api.trainerParams?.(this.key()) ?? { opponent: `league:${this.key()}` },
      ...(d.color ? { color: d.color } : {}),
      ...trainingFilterParams(this.filter()),
      // Name für die Anzeige „in den Partien von …" im Trainer (0.892.0)
      ...(this.name() ? { name: this.who() } : {}),
    };
    for (const [k, v] of Object.entries(extra)) if (v) params[k] = v;
    const path = `repertoires/${repertoire}/train`;
    this.busy.set(true);
    try {
      if (this.handoff.rookHubUrl) await this.handoff.jumpToRookHub(`${path}?${new URLSearchParams(params).toString()}`);
      else await this.leave(d, ['/' + path], params);
    } finally {
      this.busy.set(false);
    }
  }
}

/** Die Texte ohne gesetzte Sprache (Specs) — dieselben wie `prep.trainingRepertoire.*` bzw. `playerCard.lines.*` in de.json. */
const GERMAN: Record<string, string> = {
  button: 'Trainings-Repertoire anlegen ({{side}})',
  hint: 'Legt dir ein eigenes Repertoire „{{name}}“ mit den (bis zu {{max}}) Linien an, die du gegen diesen Gegner am wahrscheinlichsten triffst.',
  replaceConfirm: 'Es gibt schon ein Repertoire „{{name}}“. Seinen Inhalt durch die neu gereihten Linien ({{side}}) ersetzen? Dein Trainingsstand je Linie bleibt erhalten.',
  replace: 'Ersetzen',
  busy: 'Lege an …',
  failed: 'Das Trainings-Repertoire ließ sich nicht anlegen.',
  done: '„{{name}}“ ist fertig ({{lines}} Linien) – wird geöffnet …',
  sameRepertoire: 'Das gewählte Repertoire heißt selbst „{{name}}“ – es würde sich selbst überschreiben. Wähle ein anderes oder benenne es um.',
  allMarked: 'Alle markierten',
  estimated: 'geschätzt',
  deviatesOne: 'weicht ab: er spielt hier {{move}} ({{n}} Partie)',
  deviatesMany: 'weicht ab: er spielt hier {{move}} ({{n}} Partien)',
  deviatesTip: 'Widerspricht seinen Partien – geschätzt, als wäre er hier wie ein typischer Spieler seiner Stärke weitergegangen',
  estimatedTip: 'Geschätzt mit Lichess-Partien von Spielern der Stufe {{band}}',
  estimatedFrom: 'ab {{move}} geschätzt (Lichess {{band}})',
  pending: 'Schätzung unvollständig',
  chessable: 'Chessable',
  chessableLevel: 'Chessable · Stufe {{level}}',
  chessableTrained: 'Auf Chessable öffnen – zuletzt trainiert {{date}}, Stufe {{level}}',
  chessableLevelOnly: 'Auf Chessable öffnen – Stufe {{level}}, Trainingsdatum nicht mitgeschnitten',
  chessableNever: 'Auf Chessable öffnen – dort noch nicht trainiert',
  skippedAlternatives: '{{n}} ungelernte Chessable-Alternativen ausgelassen.',
  excludedFirstMove: '{{n}} Linien ausgelassen: so eröffnet er in seinen Partien nie.',
  transposed: 'über Zugumstellung',
  transposedTip: 'Er kommt über eine andere Zugfolge in diese Linie – trainiert wird ab seiner Stellung.',
  headerFew: 'Von {{who}} nur {{n}} passende Partien – Lücken mit Lichess-Partien der Stufe {{band}} geschätzt.',
  headerNone: 'Von {{who}} keine passenden Partien – geschätzt mit Lichess-Partien der Stufe {{band}} (ein typischer Spieler seiner Stärke).',
  headerGaps: 'Wo {{who}} zu wenige Partien hat, sind die Linien mit Lichess-Partien der Stufe {{band}} geschätzt.',
  incomplete: 'Schätzung unvollständig – {{n}} Stellungen offen.',
  continue: 'Weiter rechnen',
  running: 'Schätzung läuft – noch {{n}} von {{total}} Stellungen.',
  whoHasWhich: 'Wer spielt welche Farbe',
  heHasWhite: 'Gegner hat Weiß → ich spiele Schwarz',
  heHasBlack: 'Gegner hat Schwarz → ich spiele Weiß',
  asWhite: 'ich mit Weiß',
  asBlack: 'ich mit Schwarz',
  noLinesWhite: 'Für Weiß hast du keine markierten Linien – gezeigt werden deine Linien mit Schwarz.',
  noLinesBlack: 'Für Schwarz hast du keine markierten Linien – gezeigt werden deine Linien mit Weiß.',
  deviationsButton: 'Abweichungen trainieren ({{n}})',
  deviationsHint: 'Die Stellen, an denen er dein Repertoire verlassen hat: du spielst den Weg dorthin, er spielt seinen Zug, du suchst die beste Antwort (Engine urteilt); danach seine Fortsetzungen und am Ende auf Wunsch gegen Maia.',
  deviationsList: 'Wo er abweicht ({{n}})',
  deviationItem: '{{move}} statt {{instead}} – {{n}}× gespielt',
  deviationItemOne: '{{move}} statt {{instead}} – {{n}}× gespielt',
  trainAllHint: '„Alle in dieser Reihenfolge trainieren“ gibt es für ein einzelnes Repertoire. Für alle markierten zusammen: „Trainings-Repertoire anlegen“ – das sammelt die wichtigsten Linien in einem Repertoire, das du dann trainierst.',
  // Abschnitt selbst (e1-rk-prep-card-german) — dieselben wie `playerCard.lines.*` in de.json
  'playerCard.lines.close': 'Trainingslinien schließen',
  'playerCard.lines.against': 'Trainingslinien gegen {{who}}',
  'playerCard.lines.title': 'Trainingslinien',
  'playerCard.lines.sub': '– deine Linien, wahrscheinlichste zuerst',
  'playerCard.lines.noRepertoire': 'Kein Repertoire ist für die Vorbereitung freigegeben. In RookHub unter „Repertoires“ → Bearbeiten „Für RepCheck und Vorbereitung verwenden“ anhaken.',
  'playerCard.lines.repertoire': 'Repertoire',
  'playerCard.lines.count': 'Linien',
  'playerCard.lines.countAll': 'Alle',
  'playerCard.lines.showMore': '{{n}} Linien zeigen',
  'playerCard.lines.showAll': 'Alle {{n}} zeigen',
  'playerCard.lines.basisWhite': 'Du mit Weiß – gezählt: {{n}} Partien von {{who}} mit Schwarz.',
  'playerCard.lines.basisWhiteOne': 'Du mit Weiß – gezählt: {{n}} Partie von {{who}} mit Schwarz.',
  'playerCard.lines.basisBlack': 'Du mit Schwarz – gezählt: {{n}} Partien von {{who}} mit Weiß.',
  'playerCard.lines.basisBlackOne': 'Du mit Schwarz – gezählt: {{n}} Partie von {{who}} mit Weiß.',
  'playerCard.lines.loading': 'Lade …',
  'playerCard.lines.trainAll': 'Alle in dieser Reihenfolge trainieren',
  'playerCard.lines.partial': 'Achtung: Gerechnet wird nur mit seinen jüngsten {{loaded}} von {{total}} Partien (seit {{since}}) – ältere fehlen auch im Trainings-Repertoire.',
  'playerCard.lines.probTitle': 'Wahrscheinlichkeit, dass {{who}} diese Linie spielt',
  'playerCard.lines.games': '{{n}} Partien',
  'playerCard.lines.gamesOne': '{{n}} Partie',
  'playerCard.lines.lastYear': ', zuletzt {{year}}',
  'playerCard.lines.neverReached': 'nie erreicht',
  'playerCard.lines.transposition': 'nur über Zugumstellung: {{n}} Partien',
  'playerCard.lines.transpositionOne': 'nur über Zugumstellung: {{n}} Partie',
  'playerCard.lines.untilTitle': 'Er spielt die Linie bis {{move}}, danach ist er anders weitergegangen',
  'playerCard.lines.until': 'bis {{move}} dabei',
  'playerCard.lines.prefix': 'Anfang {{p}}, {{n}} Partien',
  'playerCard.lines.prefixOne': 'Anfang {{p}}, {{n}} Partie',
  'playerCard.lines.trainLine': 'Linie {{line}} trainieren',
  'playerCard.lines.train': 'Trainieren',
  'playerCard.lines.more': '… und {{n}} weitere Linien.',
  'playerCard.lines.moreOne': '… und {{n}} weitere Linie.',
  'playerCard.lines.noLines': 'Für diese Farbe gibt es keine Linien.',
  'playerCard.lines.loadingLines': 'Lade Trainingslinien …',
  'playerCard.lines.error': 'Die Trainingslinien konnten nicht geladen werden.',
  'playerCard.lines.thisOpponent': 'diesen Gegner',
};
