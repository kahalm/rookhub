import { AuthService } from '../../core/auth.service';
import { RoomLauncherService, roomInjectorOrNull } from '../analysis/room/room-launcher.service';
import { joinRoomTitle, pgnDateText } from '../analysis/room/room-launch';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, viewChild, Injector, afterNextRender } from '@angular/core';
import { DatePipe, Location } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { formatSecondsClock } from '../../shared/clock-format.util';
import { ClampMoreDirective } from '../../shared/clamp-more/clamp-more.directive';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { SanPipe } from '../../shared/chess/san.pipe';
import { whiteToMove } from '../../shared/chess/fen-side';
import { activeSegmentAt, isValidFen } from './training-drill.util';
import { nextTurn, previousTurn, sortedTurns, speakerBands, speakerName, turnIndexAt } from './training-speaker.util';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { TrainingListState, trainingListState } from './training-list-state';
import { TrainingSharePanelComponent } from './training-share-panel.component';
import { LatestRequest } from '../../shared/latest-request.util';
import {
  TrainingGame, TrainingLesson, TrainingSegment, TrainingVideosService, trainingGameLabel, trainingPartKey,
} from './training-videos.service';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';
import { formatResult } from '../../shared/format/result';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const KNOWN_TAGS = new Set(['question', 'key', 'mistake', 'plan', 'opening', 'endgame', 'tactic']);

/**
 * `/training-videos/:id` — eine Trainerstunde: Video (natives `<video>`, Ausweis `?t=`) und Brett mit der Stellung des
 * gewählten bzw. gerade laufenden Segments, daneben die Segmentliste (Zeit, Zug, Kommentar, Schlagwörter). Ein Klick
 * auf ein Segment spult das Video dorthin; beim Abspielen folgt die Markierung (und das Brett) der Videozeit. `?t=` und
 * `?seg=` springen. Darunter die Partien der Stunde (Link zur RookHub-Partie, Analysebaum im Analysebrett).
 *
 * `timeupdate` (≈ 4×/s) hängt per `addEventListener` am Element, nicht im Template: ein Template-Listener zeichnete die
 * Seite bei jedem Ereignis neu; so ändert sich nur das Signal, und das nur, wenn ein anderes Segment dran ist.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-training-lesson',
  standalone: true,
  imports: [SpokenMovesDirective, DatePipe, RouterLink, MatButtonModule, MatIconModule, TranslatePipe, ClampMoreDirective, IconLabelDirective,
    LoadErrorComponent, LoadingSpinnerComponent, ChessBoardComponent, SanPipe, TrainingSharePanelComponent, ShareUnavailableComponent],
  template: `
    <div class="page">
      @if (loading()) {
        <app-loading-spinner />
      } @else if (notFound()) {
        @if (shareToken) {
          <!-- Abgelaufen, widerrufen oder unbekannt: für den Gast dieselbe Seite, ohne Einzelheiten. -->
          <app-share-unavailable titleKey="trainingVideos.share.expiredTitle" textKey="trainingVideos.share.expiredText" />
        } @else {
          <div class="empty-state">
            <p>{{ 'trainingVideos.lesson.notFound' | translate }}</p>
            <a mat-stroked-button routerLink="/training-videos">{{ 'trainingVideos.toList' | translate }}</a>
          </div>
        }
      } @else if (loadFailed()) {
        <app-load-error (retry)="load()" />
      } @else if (lesson(); as l) {
        <div class="header">
          <div class="title">
            @if (!shareToken) {
              <a mat-icon-button class="tv-back" [routerLink]="backToList()"
                 [appIconLabel]="'common.back' | translate"><mat-icon>arrow_back</mat-icon></a>
            }
            <h1 class="rh-dots"><span>{{ 'trainingVideos.lesson.title' | translate: { date: (l.date | date: 'mediumDate') } }}</span><span class="part-label">{{ partKey(l.part) | translate }}</span></h1>
          </div>
          <div class="header-actions">
            @for (o of shareToken ? [] : (l.otherParts ?? []); track o.id) {
              <button mat-stroked-button type="button" class="tv-other-part" (click)="goToPart(o.id)">
                <mat-icon>swap_horiz</mat-icon>{{ (o.part === 'general' ? 'trainingVideos.part.toGeneral' : 'trainingVideos.part.toPrivate') | translate }}
              </button>
            }
            <a mat-flat-button color="primary" class="tv-drill" [routerLink]="drillLink(l)"
               [queryParams]="current() ? { seg: current()!.id } : {}" [state]="listState()">
              <mat-icon>replay</mat-icon>{{ 'trainingVideos.replay' | translate }}
            </a>
          </div>
        </div>
        <div class="rh-dots meta">
          @if (l.durationSec) { <span>{{ clock(l.durationSec) }}</span> }
          <span>{{ (segments().length === 1 ? 'trainingVideos.positionsOne' : 'trainingVideos.positions') | translate: { count: segments().length } }}</span>
          @if (l.ownerName) { <span>{{ 'trainingVideos.owner' | translate: { name: l.ownerName } }}</span> }
        </div>
        @if (shareToken) { <p class="guest-note">{{ 'trainingVideos.share.guestNote' | translate }}</p> }
        @if (l.summary) {
          <p class="summary" id="tv-lesson-sum" [appClampMore]="l.summary | san: 'text'" [clampLines]="3" [clampExpanded]="summaryOpen()">
            <span class="clamp-text"></span>
            <button type="button" class="clamp-more" aria-controls="tv-lesson-sum" [attr.aria-expanded]="summaryOpen()"
                    (click)="summaryOpen.set(!summaryOpen())">{{ (summaryOpen() ? 'common.showLess' : 'common.showMore') | translate }}</button>
          </p>
        }

        <div class="layout">
          <div class="media" #media>
            @if (l.hasVideo) {
              @if (videoSrc(); as src) {
                <video #video class="video" controls preload="metadata" playsinline [src]="src" (error)="videoFailed.set(true)"></video>
              }
              @if (videoFailed()) {
                <p class="video-error" role="alert">
                  <mat-icon aria-hidden="true">cloud_off</mat-icon>{{ 'trainingVideos.lesson.videoFailed' | translate }}
                  <button mat-button type="button" (click)="reloadVideo()">{{ 'common.retry' | translate }}</button>
                </p>
              }
              @if (turns().length && videoSrc()) {
                <div class="tv-speakers">
                  <!-- Leiste nur für die Maus (Klick = springen); die Knöpfe darunter tragen die Funktion für alle. -->
                  <div class="speaker-track" aria-hidden="true" (click)="seekTrack($event)">
                    @for (b of bands(); track $index) {
                      <span class="band" [class.alt]="slot(b.sp) === 1" [style.left.%]="b.startPct" [style.width.%]="b.widthPct"></span>
                    }
                  </div>
                  <div class="speaker-bar">
                    <span class="speaker-legend">
                      @for (sp of speakers(); track sp) {
                        <span class="speaker" [class.now]="sp === currentTurn()?.sp">
                          <span class="swatch" [class.alt]="slot(sp) === 1" aria-hidden="true"></span>{{ name(sp) }}
                        </span>
                      }
                    </span>
                    <span class="speaker-actions">
                      <button mat-icon-button type="button" class="tv-speaker-prev" (click)="jumpPrevSpeaker()"
                              [appIconLabel]="'trainingVideos.speaker.prev' | translate"><mat-icon>skip_previous</mat-icon></button>
                      <button mat-stroked-button type="button" class="tv-speaker-next" (click)="jumpNextSpeaker()"
                              [appIconLabel]="upcoming() ? ('trainingVideos.speaker.nextTo' | translate: { name: name(upcoming()!.sp), time: clock(upcoming()!.t) }) : ('trainingVideos.speaker.next' | translate)">
                        <mat-icon>skip_next</mat-icon>{{ 'trainingVideos.speaker.next' | translate }}
                      </button>
                    </span>
                  </div>
                </div>
              }
            } @else {
              <p class="no-video">{{ 'trainingVideos.lesson.noVideo' | translate }}</p>
            }
            <div class="board-wrap">
              <app-chess-board [flipTool]="false" [fen]="boardFen()" [flipped]="flipped()" />
              <div class="board-bar">
                <span class="board-hint">{{ (whiteMoves() ? 'common.whiteToMove' : 'common.blackToMove') | translate }}</span>
                <button mat-icon-button type="button" (click)="flipped.set(!flipped())" [appIconLabel]="'trainingVideos.flip' | translate">
                  <mat-icon>cached</mat-icon>
                </button>
              </div>
            </div>
            @if (current(); as s) {
              <div class="current" aria-live="polite">
                @if (s.move) { <strong class="cur-move">{{ s.move | san:'spoken' }}</strong> }
                @if (s.comment) { <p>{{ s.comment | san: 'spokenText' }}</p> }
                @if (s.quote) { <p class="quote">{{ 'trainingVideos.quote' | translate: { text: s.quote } }}</p> }
                @if (s.variations) { <p class="variations"><span class="lbl">{{ 'trainingVideos.drill.variations' | translate }}:</span> {{ s.variations | san: 'spokenText' }}</p> }
              </div>
            }
          </div>

          <section class="segments" [attr.aria-label]="'trainingVideos.lesson.segments' | translate">
            <h2>{{ 'trainingVideos.lesson.segments' | translate }}</h2>
            <ol class="seg-list" #segList>
              @for (s of segments(); track s.id) {
                <li>
                  <button type="button" class="seg" appSpokenMoves [class.active]="s.id === selectedId()" [attr.aria-current]="s.id === selectedId() ? 'true' : null"
                          [attr.data-seg]="s.id" (click)="select(s, true)">
                    <span class="seg-head">
                      <span class="time">{{ clock(s.startSec) }}</span>
                      @if (s.move) { <strong>{{ s.move | san }}</strong> }
                      @if (s.moveKind === 'analysis') { <span class="chip">{{ 'trainingVideos.moveKind.analysis' | translate }}</span> }
                      @for (t of knownTags(s); track t) { <span class="chip">{{ 'trainingVideos.tags.' + t | translate }}</span> }
                      @if (!s.fen) { <span class="chip">{{ 'trainingVideos.lesson.noPosition' | translate }}</span> }
                    </span>
                    @if (s.comment) { <span class="seg-comment">{{ s.comment | san: 'text' }}</span> }
                  </button>
                </li>
              }
            </ol>
          </section>
        </div>

        @if (l.games.length) {
          <section class="games">
            <h2>{{ 'trainingVideos.lesson.games' | translate }}</h2>
            <ul>
              @for (g of l.games; track g.key) {
                <li class="game">
                  <div class="game-info">
                    <span class="game-name">{{ label(g) }}</span>
                    <span class="rh-dots game-meta">
                      <span class="chip">{{ kindKey(g) | translate }}</span>
                      @if (g.event) { <span>{{ g.event }}</span> }
                      @if (g.year) { <span>{{ g.year }}</span> }
                      @if (formatResult(g.result); as r) { <span>{{ r }}</span> }
                    </span>
                  </div>
                  <div class="game-actions">
                    @if (l.hasVideo && g.fromSec != null) {
                      <button mat-button type="button" class="tv-game-seek" (click)="seek(g.fromSec, true)">▶ {{ clock(g.fromSec) }}</button>
                    }
                    @if (g.rookhubGameId && !shareToken) {
                      <a mat-button class="tv-game-open" [routerLink]="['/games', g.rookhubGameId]"><mat-icon>sports_esports</mat-icon>{{ 'trainingVideos.lesson.openGame' | translate }}</a>
                    }
                    @if (l.analysisPgns[g.key] || l.pgns[g.key]) {
                      <button mat-button type="button" class="tv-game-analysis" (click)="openAnalysis(g)">
                        <mat-icon>account_tree</mat-icon>{{ (l.analysisPgns[g.key] ? 'trainingVideos.lesson.openAnalysis' : 'trainingVideos.lesson.openBoard') | translate }}
                      </button>
                      @if (loggedIn) {
                        <!-- „Gemeinsam analysieren“ (1.103.0): Analysebaum bzw. Partie der Trainerstunde in einen Raum. -->
                        <button mat-button type="button" class="tv-game-room" (click)="openRoom(g)">
                          <mat-icon>groups</mat-icon>{{ 'analysisRoom.start' | translate }}
                        </button>
                      }
                    }
                  </div>
                </li>
              }
            </ul>
          </section>
        }
        @if (!shareToken && !l.ownerName) {
          <app-training-share-panel [lessonId]="l.id" />
        }
      }
    </div>
  `,
  styles: [`
    .page { max-width: min(var(--page-max-width), 96vw); margin: 0 auto; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .title { display: flex; align-items: center; gap: 4px; min-width: 0; }
    .header h1 { margin: 0; font-size: 1.4rem; overflow-wrap: anywhere; align-items: baseline; }
    .header-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
    .part-label { font-weight: 400; font-size: .7em; color: var(--mat-sys-on-surface-variant); white-space: nowrap; }
    .meta { font-size: .85rem; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; margin: 4px 0 8px; }
    .summary { margin: 0 0 16px; max-width: 75ch; overflow-wrap: anywhere; }
    .clamp-more { background: none; border: 0; padding: 0 2px; color: var(--rh-accent); cursor: pointer; font: inherit; text-decoration: underline; }
    .empty-state { text-align: center; padding: 2rem 1rem; }
    .guest-note { margin: 0 0 8px; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .media { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
    .video { width: 100%; max-width: 100%; max-height: 70vh; background: black; border-radius: 8px; display: block; }
    .video-error { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--rh-error); margin: 0; }
    .tv-speakers { display: flex; flex-direction: column; gap: 4px; margin-top: -4px; }
    .speaker-track { position: relative; height: 8px; border-radius: 4px; cursor: pointer; overflow: hidden;
      background: color-mix(in srgb, currentColor 10%, transparent); }
    @media (pointer: coarse) { .speaker-track { height: 12px; } }
    /* zwei Sprecher: Akzent voll / Akzent hell — unterscheidbar auch in Graustufen (E-Ink), Namen stehen in der Legende */
    .band { position: absolute; top: 0; bottom: 0; background: var(--rh-accent); }
    .band.alt, .swatch.alt { background: color-mix(in srgb, var(--rh-accent) 35%, transparent); }
    .speaker-bar { display: flex; align-items: center; justify-content: space-between; gap: 4px 12px; flex-wrap: wrap; }
    .speaker-legend { display: flex; gap: 12px; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .speaker { display: inline-flex; align-items: center; gap: 6px; }
    .speaker.now { font-weight: 600; color: var(--mat-sys-on-surface); }
    .swatch { width: 12px; height: 12px; border-radius: 3px; background: var(--rh-accent); }
    .speaker-actions { display: flex; align-items: center; gap: 4px; }
    .speaker-actions .tv-speaker-next { min-height: 44px; }
    .no-video { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .board-wrap { width: min(100%, 420px); align-self: center; }
    .board-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .current { overflow-wrap: anywhere; }
    .current p { margin: 4px 0; }
    .quote { font-style: italic; }
    .lbl { color: var(--mat-sys-on-surface-variant); }
    .segments h2, .games h2 { font-size: 1.1rem; margin: 0 0 8px; }
    .seg-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .seg { display: flex; flex-direction: column; gap: 2px; width: 100%; min-height: 44px; text-align: start; padding: 8px 10px;
      background: none; color: inherit; font: inherit; border: 1px solid var(--mat-sys-outline-variant); border-radius: 8px; cursor: pointer; }
    .seg:hover { background: color-mix(in srgb, var(--rh-accent) 8%, transparent); }
    /* gewählt: Fläche UND Rahmen (Bedeutung nie nur über Farbe, E-Ink: aria-current → Innenrahmen + fett) */
    .seg.active { border: 2px solid var(--rh-accent); background: color-mix(in srgb, var(--rh-accent) 14%, transparent); padding: 7px 9px; }
    .seg-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .time { font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface-variant); font-size: .85rem; }
    .seg-comment { overflow-wrap: anywhere; font-size: .92rem; }
    .chip { font-size: .72rem; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 10%, transparent); white-space: nowrap; }
    .games { margin-top: 24px; }
    .games ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .game { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px;
      border-bottom: 1px solid var(--mat-sys-outline-variant); padding-bottom: 6px; }
    .game-info { display: flex; flex-direction: column; min-width: 0; }
    .game-name { font-weight: 500; overflow-wrap: anywhere; }
    .game-meta { font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .game-actions { display: flex; flex-wrap: wrap; gap: 4px; }
    .game-actions > * { min-height: 44px; }
    @media (min-width: 900px) {
      .layout { grid-template-columns: minmax(0, 1.25fr) minmax(300px, 1fr); align-items: start; }
      /* So hoch wie Video + Brett daneben (--media-height, gemessen), am hohen Fenster bis zu dessen Unterkante. */
      .segments { display: flex; flex-direction: column; max-height: max(calc(100vh - 146px), var(--media-height, 0px)); }
      .segments h2 { flex: none; }
      .seg-list { min-height: 0; overflow-y: auto; padding-right: 4px;
        /* Weiterscroll-Schatten ohne Skript wie .side-panel--fit im Repertoire (DESIGN 5.3): nur sichtbar, solange unten noch
           etwas kommt (d13-rk-stellungsliste-ohne-scrollhinweis). Die Einträge haben keine eigene Fläche. */
        background:
          linear-gradient(to bottom, transparent, var(--mat-sys-surface) 70%) center bottom / 100% 32px no-repeat local,
          radial-gradient(farthest-side at 50% 100%, color-mix(in srgb, currentColor 30%, transparent), transparent)
            center bottom / 100% 14px no-repeat scroll; }
    }
  `],
})
export class TrainingLessonComponent implements OnInit {
  protected readonly formatResult = formatResult;
  private readonly svc = inject(TrainingVideosService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly auth = inject(AuthService);
  /** Erst beim Klick holen: manche Specs bauen die Komponente per `new` bzw. mit einem Injector ohne Wurzel-Dienste. */
  private readonly roomInjector = roomInjectorOrNull();
  private get roomLauncher(): RoomLauncherService { return this.roomInjector!.get(RoomLauncherService); }

  readonly lesson = signal<TrainingLesson | null>(null);
  private readonly location = inject(Location);
  /** Die Liste, aus der die Stunde geöffnet wurde (Teil, „alle“, Suche); sonst führt der Pfeil zum Teil der Stunde. */
  readonly listState = signal<TrainingListState>({});
  readonly backToList = computed(() => {
    const url = this.listState().trainingList;
    return url ? this.router.parseUrl(url)
      : this.router.createUrlTree(['/training-videos'], { queryParams: { part: this.lesson()?.part ?? 'private' } });
  });
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly notFound = signal(false);
  readonly summaryOpen = signal(false);
  readonly videoSrc = signal<string | null>(null);
  readonly videoFailed = signal(false);
  readonly flipped = signal(false);
  readonly selectedId = signal<number | null>(null);
  /** `/tl/:token` (Teilen-Link, ohne Anmeldung): nur lesen — kein Weg zur Liste, zu anderen Teilen oder eigenen Partien,
   *  kein Teilen; das Video holt der Server über das Token. */
  readonly shareToken: string | null = this.route.snapshot.data?.['mode'] === 'share' ? this.route.snapshot.paramMap.get('token') : null;

  /** Segmente nach Zeit. */
  readonly segments = computed(() => [...(this.lesson()?.segments ?? [])].sort((a, b) => a.startSec - b.startSec || a.id - b.id));
  readonly current = computed(() => this.segments().find(s => s.id === this.selectedId()) ?? null);
  /** Brett: Stellung des gewählten Segments, sonst die zuletzt gezeigte (ein Segment ohne FEN lässt das Brett stehen). */
  private lastFen = START_FEN;
  readonly boardFen = computed(() => {
    const f = this.current()?.fen;
    if (isValidFen(f)) this.lastFen = f;
    else if (!this.current()) this.lastFen = this.segments().find(s => isValidFen(s.fen))?.fen ?? START_FEN;
    return this.lastFen;
  });
  readonly whiteMoves = computed(() => whiteToMove(this.boardFen()));

  /** Sprecherwechsel (aus der Diarisierung, kurze Einwürfe schon geglättet); leer = kein Knopf, keine Leiste. */
  readonly turns = computed(() => sortedTurns(this.lesson()?.speakerTurns));
  /** Die Sprecher in fester Reihenfolge (alphabetisch) — Platz 0 = Akzent voll, 1 = hell. */
  readonly speakers = computed(() => [...new Set(this.turns().map(t => t.sp))].sort());
  /** Index des laufenden Beitrags; gesetzt nur, wenn er wechselt (wie die Segment-Auswahl). */
  readonly turnIdx = signal(-1);
  readonly currentTurn = computed(() => this.turns()[this.turnIdx()] ?? null);
  readonly upcoming = computed(() => this.turns()[this.turnIdx() + 1] ?? null);
  /** Videolänge für die Leiste: aus dem Video, sonst aus der Datei. */
  private readonly videoDuration = signal<number | null>(null);
  readonly bands = computed(() => speakerBands(this.turns(), this.videoDuration() ?? this.lesson()?.durationSec ?? 0));

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly injector = inject(Injector);
  private readonly segList = viewChild<ElementRef<HTMLElement>>('segList');
  private readonly media = viewChild<ElementRef<HTMLElement>>('media');
  /** Sprung, der wartet, bis das Video seine Länge kennt (vorher ignorieren Browser `currentTime`). */
  private pendingSeek: { t: number; play: boolean } | null = null;
  private lastActiveId: number | null = null;

  constructor() {
    effect(onCleanup => {
      const el = this.video()?.nativeElement;
      if (!el) return;
      const onTime = () => this.onTimeUpdate(el.currentTime);
      const onMeta = () => {
        if (Number.isFinite(el.duration) && el.duration > 0) this.videoDuration.set(el.duration);
        this.applyPendingSeek(el);
      };
      el.addEventListener('timeupdate', onTime);
      el.addEventListener('loadedmetadata', onMeta);
      if (el.readyState >= 1) this.applyPendingSeek(el);
      onCleanup(() => { el.removeEventListener('timeupdate', onTime); el.removeEventListener('loadedmetadata', onMeta); });
    });
    effect(onCleanup => {
      const el = this.media()?.nativeElement;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => el.parentElement?.style.setProperty('--media-height', `${el.offsetHeight}px`));
      observer.observe(el);
      onCleanup(() => observer.disconnect());
    });
    inject(DestroyRef).onDestroy(() => {
      this.lessonRequest.cancel();
      this.videoRequest.cancel();
      this.video()?.nativeElement.pause();
    });
  }

  private readonly destroyRef = inject(DestroyRef);

  /** Nur die Antwort zur aktuellen Adresse zählt. */
  private readonly lessonRequest = new LatestRequest();
  private readonly videoRequest = new LatestRequest();

  /** Neu laden, wenn die Id wechselt — „zum anderen Teil“ bleibt auf derselben Komponente. */
  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.load());
  }

  load(): void {
    this.lessonRequest.cancel();
    this.videoRequest.cancel();
    if (this.shareToken !== null) { this.loadShared(this.shareToken); return; }
    this.listState.set(trainingListState(this.location));
    const id = Number(this.route.snapshot.paramMap.get('id'));
    if (this.lesson() && this.lesson()!.id !== id) {
      this.video()?.nativeElement.pause();
      this.lesson.set(null);
      this.videoSrc.set(null);
      this.selectedId.set(null);
      this.turnIdx.set(-1);
      this.videoDuration.set(null);
      this.lastActiveId = null;
      this.pendingSeek = null;
    }
    this.loading.set(true);
    this.loadFailed.set(false);
    this.notFound.set(false);
    if (!Number.isInteger(id) || id <= 0) { this.notFound.set(true); this.loading.set(false); return; }
    this.lessonRequest.run(this.svc.get(id), {
      next: l => {
        this.lesson.set(l);
        this.loading.set(false);
        this.applyQuery();
        if (l.hasVideo) this.loadVideo();
      },
      error: (err: HttpErrorResponse) => {
        if (err?.status === 404) this.notFound.set(true); else this.loadFailed.set(true);
        this.loading.set(false);
      },
    });
  }

  /** Gast über den Teilen-Link: 404 (unbekannt) und 410 (abgelaufen/widerrufen) zeigen dieselbe „Link abgelaufen“-Seite. */
  private loadShared(token: string): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.notFound.set(false);
    this.lessonRequest.run(this.svc.getShared(token), {
      next: l => {
        this.lesson.set(l);
        this.loading.set(false);
        this.applyQuery();
        if (l.hasVideo) this.loadVideo();
      },
      error: (err: HttpErrorResponse) => {
        if (err?.status === 404 || err?.status === 410) this.notFound.set(true); else this.loadFailed.set(true);
        this.loading.set(false);
      },
    });
  }

  drillLink(l: TrainingLesson): unknown[] {
    return this.shareToken !== null ? ['/tl', this.shareToken, 'drill'] : ['/training-videos', l.id, 'drill'];
  }

  private applyQuery(): void {
    const q = this.route.snapshot.queryParamMap;
    const seg = Number(q.get('seg'));
    const t = Number(q.get('t'));
    const s = Number.isInteger(seg) ? this.segments().find(x => x.id === seg) : undefined;
    if (s) this.selectedId.set(s.id);
    const at = q.has('t') && Number.isFinite(t) ? t : s?.startSec;
    if (at != null) {
      this.pendingSeek = { t: Math.max(0, at), play: false };
      if (!s) { const a = activeSegmentAt(this.segments(), at); if (a) this.selectedId.set(a.id); }
    }
    const id = this.selectedId();
    this.lastActiveId = id;
    // Aus der Suche: die gewählte Stellung liegt oft weit unten in der Liste.
    if (id != null) afterNextRender(() => this.scrollListTo(id), { injector: this.injector });
  }

  private loadVideo(): void {
    const l = this.lesson();
    if (!l) return;
    this.videoFailed.set(false);
    if (this.shareToken !== null) { this.videoSrc.set(this.svc.sharedVideoUrl(this.shareToken)); return; }
    this.videoRequest.run(this.svc.accessToken(), {
      next: token => this.videoSrc.set(this.svc.videoUrl(l.id, token)),
      error: () => this.videoFailed.set(true),
    });
  }

  /** Zum anderen Teil derselben Stunde, an der aktuellen Videostelle (beide Teile zeigen dasselbe Video). */
  goToPart(id: number): void {
    const el = this.video()?.nativeElement;
    const t = el && el.currentTime > 0 ? Math.floor(el.currentTime) : null;
    void this.router.navigate(['/training-videos', id], { queryParams: t != null ? { t } : {} });
  }

  partKey(part: string | null | undefined): string { return trainingPartKey(part); }

  reloadVideo(): void {
    const el = this.video()?.nativeElement;
    if (el && !this.pendingSeek) this.pendingSeek = { t: el.currentTime, play: false };
    if (this.shareToken === null) this.svc.forgetToken();
    const before = this.videoSrc();
    this.videoSrc.set(null);
    this.loadVideo();
    if (el && this.videoSrc() === before) el.load();   // gleiche Adresse (Teilen-Link): das Element lädt nicht von selbst neu
  }

  /** Segment wählen: Brett zeigt seine Stellung; mit `seekVideo` spult das Video an seinen Anfang. */
  select(s: TrainingSegment, seekVideo: boolean): void {
    this.selectedId.set(s.id);
    this.lastActiveId = s.id;
    if (seekVideo && this.lesson()?.hasVideo) this.seek(s.startSec, false);
  }

  /** Video an `t`; `play` = danach abspielen (sonst bleibt der Zustand, wie er ist). */
  seek(t: number, play: boolean): void {
    const el = this.video()?.nativeElement;
    if (!el || el.readyState < 1) { this.pendingSeek = { t, play }; return; }
    el.currentTime = t;
    if (play) void el.play().catch(() => { /* Autoplay-Sperre: der Nutzer drückt selbst ▶ */ });
  }

  private applyPendingSeek(el: HTMLVideoElement): void {
    const p = this.pendingSeek;
    if (!p) return;
    this.pendingSeek = null;
    el.currentTime = p.t;
    if (p.play) void el.play().catch(() => { /* s. o. */ });
  }

  /** Während das Video läuft, folgt die Auswahl der Zeit — gesetzt wird nur, wenn ein ANDERES Segment dran ist. */
  private onTimeUpdate(t: number): void {
    this.followSpeaker(t);
    const active = activeSegmentAt(this.segments(), t);
    const id = active?.id ?? null;
    if (id === null || id === this.lastActiveId) return;
    this.lastActiveId = id;
    this.selectedId.set(id);
    this.scrollListTo(id);
  }

  private followSpeaker(t: number): void {
    if (!this.turns().length) return;
    const i = turnIndexAt(this.turns(), t);
    if (i !== this.turnIdx()) this.turnIdx.set(i);
  }

  /** Aktuelle Videozeit (oder der wartende Sprung, solange das Video noch lädt). */
  private now(): number {
    const el = this.video()?.nativeElement;
    return el && el.readyState >= 1 ? el.currentTime : this.pendingSeek?.t ?? 0;
  }

  /** „Nächster Sprecher“: an den Beginn des nächsten Redebeitrags (Wiedergabe läuft weiter, wie sie war). */
  jumpNextSpeaker(): void {
    const n = nextTurn(this.turns(), this.now());
    if (!n) return;
    this.seek(n.t, false);
    this.followSpeaker(n.t);
  }

  /** Zurück an den Anfang des laufenden Beitrags; direkt nach einem Wechsel (< 3 s) an den des vorigen. */
  jumpPrevSpeaker(): void {
    const p = previousTurn(this.turns(), this.now());
    const t = p?.t ?? 0;
    this.seek(t, false);
    this.followSpeaker(t);
  }

  /** Klick in die Sprecherleiste: an den Beginn des Beitrags unter dem Zeiger. */
  seekTrack(e: MouseEvent): void {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const dur = this.videoDuration() ?? this.lesson()?.durationSec ?? 0;
    if (!(box.width > 0) || !(dur > 0)) return;
    const at = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * dur;
    const turn = this.turns()[turnIndexAt(this.turns(), at)];
    const t = turn?.t ?? 0;
    this.seek(t, false);
    this.followSpeaker(t);
  }

  name(sp: string): string { return speakerName(sp); }
  slot(sp: string): number { return this.speakers().indexOf(sp) % 2; }

  /** Nur der Kasten der Liste scrollt (zweispaltig), nie die Seite. */
  private scrollListTo(id: number): void {
    const box = this.segList()?.nativeElement;
    if (!box || box.scrollHeight <= box.clientHeight) return;
    const item = box.querySelector<HTMLElement>(`[data-seg="${id}"]`);
    if (!item) return;
    const top = item.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - 8);
  }

  /** Analysebaum (bzw. Partie) im Analysebrett — als Router-State wie „In Analyse öffnen“ der Partienliste. */
  openAnalysis(g: TrainingGame): void {
    const l = this.lesson();
    const pgn = l?.analysisPgns[g.key] || l?.pgns[g.key];
    if (pgn) void this.router.navigate(['/analysis'], { state: { pgn } });
  }

  /** „Gemeinsam analysieren“ (1.103.0): Analysebaum bzw. Partie in einen Raum; Name „Partie · Trainerstunde <Datum>“. */
  openRoom(g: TrainingGame): void {
    const l = this.lesson();
    const pgn = l?.analysisPgns[g.key] || l?.pgns[g.key];
    if (!pgn || !l) return;
    const date = pgnDateText(l.date, this.translate.currentLang() || 'de');
    this.roomLauncher.open({ title: joinRoomTitle(this.label(g), this.translate.instant('trainingVideos.lesson.title', { date })), pgn, ply: 0 });
  }

  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  knownTags(s: TrainingSegment): string[] { return (s.tags ?? []).filter(t => KNOWN_TAGS.has(t)); }
  clock(sec: number): string { return formatSecondsClock(sec); }
  label(g: TrainingGame): string { return trainingGameLabel(g, this.translate.instant('trainingVideos.unknownPlayer')); }
  kindKey(g: TrainingGame): string {
    return ['own', 'lesson', 'exercise'].includes(g.kind) ? 'trainingVideos.kind.' + g.kind : 'trainingVideos.kind.lesson';
  }
}
