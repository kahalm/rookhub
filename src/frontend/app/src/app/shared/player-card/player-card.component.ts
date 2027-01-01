import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { AuthService } from '@rh/core/auth.service';
import { PLAYER_CARD_API } from './player-card-api';
import { MyGamesService } from '@lh/core/my-games.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SPEED } from '@lh/core/league-format';
import { cardCount, cardDate, cardLang, cardPct, cardSanText } from './card-lang';
import { OpeningStats, PlayerCard, ProfileView, RecentGame, TreeFilter } from '@lh/core/league.models';
import { TREE_FILTER_KEY, effectiveTreeFilter, normalizeTreeFilter, openingTreeFilter } from './tree-filter';
import { localStore, readJson, writeJson } from '@rh/core/local-json-store';
import { downloadBlob } from '@rh/shared/download.util';
import { GameReplayComponent } from './game-replay.component';
import { OnlineAccountsComponent } from './online-accounts.component';
import { OpeningTreeComponent } from './opening-tree.component';
import { TreeFilterBarComponent } from './tree-filter-bar.component';
import { TrainingLinesComponent } from './training-lines.component';
import { copyText } from '../clipboard.util';
import { familyHost } from '../../core/partner-site';

type Show = 'w' | 's' | 'b';

/** Partiequellen, wie der Server sie nennt → Sprachschlüssel („beide“ = Lumbra und chess-results). */
const SOURCE_NAMES: Record<string, string> = {
  Mega: 'playerCard.srcMega', Lumbra: 'playerCard.srcLumbra', 'Mega+Lumbra': 'playerCard.srcMegaLumbra', beide: 'playerCard.srcLumbraResults',
};

/** Eröffnungsnamen zum ersten Zug (Sprachschlüssel, e1-rk-prep-card-german); ohne Namen steht der Zug selbst da. */
const OPENINGS_WHITE: Record<string, string> = {
  c4: 'playerCard.opening.english', Nf3: 'playerCard.opening.reti', f4: 'playerCard.opening.bird', b3: 'playerCard.opening.larsen',
};
const OPENINGS_VS_E4: Record<string, string> = {
  c5: 'playerCard.opening.sicilian', e6: 'playerCard.opening.french', c6: 'playerCard.opening.caroKann',
  d6: 'playerCard.opening.pircPhilidor', g6: 'playerCard.opening.modern', d5: 'playerCard.opening.scandinavian',
  Nf6: 'playerCard.opening.alekhine', b6: 'playerCard.opening.owen', Nc6: 'playerCard.opening.nimzowitsch',
};
const OPENINGS_VS_D4: Record<string, string> = {
  Nf6: 'playerCard.opening.indian', f5: 'playerCard.opening.dutch', g6: 'playerCard.opening.modern',
  c5: 'playerCard.opening.benoni', Nc6: 'playerCard.opening.chigorin',
};

/**
 * Spielerkarte als Dialog: Partien (Lumbra + chess-results + Vereins-Datenbank), Eröffnungsprofil, letzte Partien,
 * Online-Konten, PGN-Download. Aus einer Brett-Zeile geöffnet steht standardmäßig NUR die Farbe, die der
 * Spieler an diesem Brett hat (Wunsch des Nutzers), umschaltbar Weiß / Schwarz / Beide. Ein Klick auf eine der letzten
 * Partien spielt sie nach (Wunsch 2026-09-28) — die PGNs kommen erst beim ersten Klick (`…/recent`).
 */
@Component({
  selector: 'lh-player-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:popstate)': 'historyMoved()' },
  template: `
    <dialog #dlg class="card" [class.inline]="inline()" aria-labelledby="card-name" (click)="backdrop($event)" (close)="onClosed()">
      <div class="card-head">
        <div>
          <h2 id="card-name">{{ card()?.name || (loading() ? '…' : '') }}</h2>
          @if (card(); as c) {
            <!-- Jede Angabe ein eigenes Kind: den Trennpunkt setzt .rh-dots (DESIGN 5.13). -->
            <p class="card-meta rh-dots">
              <span>@if (c.n) { {{ (c.n === 1 ? 'playerCard.gamesOne' : 'playerCard.games') | translate: { n: cnt(c.n) } }} @if (c.years) { ({{ c.years[0] }}–{{ c.years[1] }}) } }
              @else { {{ 'playerCard.noGames' | translate }} }</span>
              @if (srcText(c); as src) { <span class="muted">{{ src }}</span> }
              @if (c.fide) {
              <a [href]="'https://ratings.fide.com/profile/' + c.fide" target="_blank" rel="noopener">{{ 'playerCard.fideProfile' | translate }}</a> }
              @if (photosUrl(c.name); as u) {
              <a class="card-photos" [href]="u" target="_blank" rel="noopener"
                 [title]="'playerCard.photosTitle' | translate">{{ 'playerCard.photos' | translate }}</a> }
            </p>
          }
        </div>
        <button type="button" class="card-close" [attr.aria-label]="'common.close' | translate" (click)="close()">✕</button>
      </div>
      <div class="card-body">
        @if (loading()) { <p class="muted">{{ 'playerCard.loading' | translate }}</p> }
        @if (error(); as e) { <p>{{ e | translate }}</p> }
        @if (card(); as c) {
          @if (replay(); as r) {
            <div class="actions">
              <button type="button" class="btn-sec" (click)="backToCard()">{{ 'playerCard.backToCard' | translate }}</button>
              @if (myGames.available) {
                <!-- Wunsch 2026-10-05 (0.663.0): die Partie gleich analysiert ansehen, wie auf RookHubs Partieseite -->
                <button type="button" class="btn-pri" [disabled]="gameBusy()" (click)="analyzeGame(r.pgn)"
                        [title]="'playerCard.analyzeTitle' | translate">{{ 'playerCard.analyze' | translate }}</button>
                <button type="button" class="btn-sec" [disabled]="gameBusy()" (click)="toMyGames(r.pgn)"
                        [title]="'playerCard.toMyGamesTitle' | translate">{{ 'playerCard.toMyGames' | translate }}</button>
                <button type="button" class="btn-sec" [disabled]="gameBusy()" (click)="shareGame(r.pgn)"
                        [title]="'playerCard.shareGameTitle' | translate">{{ 'playerCard.shareGame' | translate }}</button>
              }
            </div>
            @if (gameNote(); as n) {
              <p class="small game-note" [class.err]="n.err" role="status">{{ n.key | translate: n.params }}
                @if (n.key === 'playerCard.linkShown' && n.params?.['url']) {
                  <button type="button" class="btn-sec copy-link" (click)="copyGameLink(n.params!['url'] + '')">{{ 'common.copy' | translate }}</button>
                }
              </p>
            }
            <lh-game-replay [pgn]="r.pgn" [flipped]="r.flipped" />
          } @else {
          @if (color()) {
            <p class="hint">{{ (color() === 'w' ? 'playerCard.boardWhite' : 'playerCard.boardBlack') | translate: { board: board(), name: lastName(c) } }}</p>
          }
          @if (c.n || c.online) {
            <!-- Bedienzeile in einer Hülle: die Spielervorbereitung legt Farbwahl, Filter und Werkzeuge in EINE umbrechende
                 Zeile und klappt am Handy alles außer der Farbwahl hinter „Filter ▾" (prep-card.scss, z1-rk-prep-vorlauf).
                 In LeagueHub bleibt alles untereinander, den Klappknopf gibt es nur inline. -->
            <div class="controls" [class.open]="controlsOpen()" [class.tools-open]="toolsOpen()">
            <div class="actions">
              @if (c.n) {
                <div class="seg" role="group" [attr.aria-label]="'playerCard.colorGroup' | translate">
                  @for (o of options; track o.k) {
                    <button type="button" [attr.aria-pressed]="show() === o.k" (click)="show.set(o.k)">{{ o.label | translate }}</button>
                  }
                </div>
              }
              @if (inline()) {
                <button type="button" class="btn-sec ctl-toggle" [attr.aria-expanded]="controlsOpen()"
                        (click)="controlsOpen.set(!controlsOpen())">{{ 'playerCard.filter' | translate }} {{ controlsOpen() ? '▴' : '▾' }}</button>
                <!-- z2-rk-prep-filter-aktionen: PGN, Eröffnungsbaum und Trainingslinien sind Werkzeuge, keine Filter — am
                     Handy hinter einem eigenen ⋮ statt hinter „Filter ▾". -->
                <button type="button" class="btn-sec ctl-tools" [attr.aria-expanded]="toolsOpen()" [attr.aria-label]="'playerCard.tools' | translate"
                        [title]="'playerCard.tools' | translate" (click)="toolsOpen.set(!toolsOpen())">⋮</button>
              }
              @if (c.n) {
                <button type="button" class="btn-sec" (click)="download(c)">{{ (c.n === 1 ? 'playerCard.downloadPgnOne' : 'playerCard.downloadPgn') | translate: { n: cnt(c.n) } }}</button>
              }
              <button type="button" class="btn-sec tree-toggle" [attr.aria-expanded]="treeOpen()" (click)="treeOpen.set(!treeOpen())">
                {{ (treeOpen() ? 'playerCard.treeHide' : 'playerCard.treeShow') | translate }}</button>
            </div>
            <lh-tree-filter-bar [filter]="filter()" [active]="active()" [boardGames]="c.n" [onlineGames]="c.online ?? 0"
                                [unsureGames]="c.onlineUnsure ?? 0" [token]="token" [unsure]="unsureAllowed()" (changed)="setFilter($event)" />
            @if (!storedProfile()) {
              <p class="muted small filtered" role="status">
                @if (profile(); as p) { {{ (p.n === 1 ? 'playerCard.filteredOne' : 'playerCard.filtered') | translate: { n: cnt(p.n) } }}@if (p.online) { {{ 'playerCard.filteredSplit' | translate: { board: cnt(p.board), online: cnt(p.online) } }}}
                  @if (p.years) { · {{ p.years[0] }}–{{ p.years[1] }} } }
                @if (profileLoading()) { {{ 'playerCard.loadingShort' | translate }} }
                @if (profileError(); as e) { <span class="err">{{ e | translate }}</span> }
              </p>
            }
            @if (treeOpen()) {
              <lh-opening-tree [fide]="key(c)" [token]="token" [startColor]="show() === 's' ? 's' : 'w'" [filter]="active()" />
            }
            @if (training()) {
              <!-- Trainingslinien gegen diesen Spieler (2026-10-07): nur angemeldet, nie über einen Teilen-Link -->
              <!-- Vorgabe der Farbe aus der Begegnung (Brett bekannt): color() = SEINE Farbe dort (2026-10-10) -->
              <lh-training-lines [key]="key(c)" [name]="c.name ?? ''" [filter]="active()" [opponentColor]="board() !== null ? color() : null" />
            }
            </div>
          } @else if (inline() && filter().years) {
            <!-- Spielervorbereitung: die Karte lädt nur den Zeitraum. Ohne Partien darin bleibt er wählbar, auch am Handy (nicht hinter
                 „Filter ▾"), sonst käme man an die älteren nicht heran. In LeagueHub enthält die Karte immer alle Jahre. -->
            <lh-tree-filter-bar [filter]="filter()" [active]="active()" [token]="token" (changed)="setFilter($event)" />
          }
          @if (sections(); as sec) {
            @if (sec.n) {
              <!-- Jeder Abschnitt in einer eigenen Hülle: die Spielervorbereitung füllt damit ein Zwei-Spalten-Raster
                   paarweise (Weiß | gegen 1.e4, gegen 1.d4 | gegen andere — prep-card.scss, d2-rk-prep-wide,
                   z1-rk-prep-spalten); in LeagueHub bleiben sie untereinander. -->
              <div class="sides">
              @if (show() !== 's') {
                <div class="side side-white">
                <h3>{{ 'playerCard.withWhite' | translate }} <span class="muted">({{ (sec.white?.n === 1 ? 'playerCard.gamesOne' : 'playerCard.games') | translate: { n: cnt(sec.white?.n) } }})</span></h3>
                <ng-container *ngTemplateOutlet="first; context: { s: sec.white, names: OPENINGS_WHITE }" />
                </div>
              }
              @if (show() !== 'w') {
                <div class="side side-black">
                <h3>{{ 'playerCard.vsE4' | translate }} <span class="muted">({{ cnt(sec.black_e4?.n) }})</span></h3>
                <ng-container *ngTemplateOutlet="first; context: { s: sec.black_e4, names: OPENINGS_VS_E4 }" />
                </div>
                <div class="side side-black">
                <h3>{{ 'playerCard.vsD4' | translate }} <span class="muted">({{ cnt(sec.black_d4?.n) }})</span></h3>
                <ng-container *ngTemplateOutlet="first; context: { s: sec.black_d4, names: OPENINGS_VS_D4 }" />
                </div>
                @if (sec.black_other?.n) {
                  <div class="side side-black">
                  <h3>{{ 'playerCard.vsOther' | translate }} <span class="muted">({{ cnt(sec.black_other?.n) }})</span></h3>
                  <ng-container *ngTemplateOutlet="first; context: { s: sec.black_other, names: null }" />
                  </div>
                }
              }
              </div>
            } @else if (!storedProfile() && !profileLoading()) {
              <p class="muted">{{ 'playerCard.noFilterGames' | translate }}</p>
            }
          }
          @if (c.recent?.length) {
            <h3>{{ (show() === 'w' ? 'playerCard.recentWhite' : show() === 's' ? 'playerCard.recentBlack' : 'playerCard.recent') | translate }}
              <span class="muted small"> {{ 'playerCard.recentHint' | translate }}</span></h3>
            @if (replayError(); as e) { <p class="err small">{{ e | translate }}</p> }
            @if (show() !== 'b' && colorFailed()[show() === 'w' ? 'w' : 's']) {
              <p class="err small">{{ 'playerCard.recentError' | translate }}</p>
            } @else if (recentShown(); as list) {
              @if (!list.length) { <p class="muted small">{{ (show() === 'w' ? 'playerCard.noGamesWhite' : 'playerCard.noGamesBlack') | translate }}</p> }
            } @else { <p class="muted small">{{ 'playerCard.loading' | translate }}</p> }
            <table class="recent">
              @for (g of recentShown() ?? []; track $index) {
                <tr tabindex="0" role="button" [class.busy]="replayLoading()"
                    [attr.aria-label]="('playerCard.replayAria' | translate: { name: g.vs || '?' }) + (show() === 'b' ? ', ' + ((g.color === 'w' ? 'playerCard.asWhite' : 'playerCard.asBlack') | translate) : '')"
                    (click)="openGame(c, $index)" (keydown.enter)="openGame(c, $index)">
                  <!-- Farbe des Spielers der Karte, deshalb nicht am Namen des Gegners; bei „Weiß“/„Schwarz“ sagt sie die Überschrift (d15) -->
                  <td class="num muted">@if (show() === 'b') {<span class="sq mini" [class.w]="g.color === 'w'" [class.s]="g.color === 's'" role="img"
                            [attr.title]="(g.color === 'w' ? 'playerCard.asWhite' : 'playerCard.asBlack') | translate"
                            [attr.aria-label]="(g.color === 'w' ? 'playerCard.asWhite' : 'playerCard.asBlack') | translate"></span>}{{ date(g.date) }}</td>
                  <td>{{ g.vs || '?' }}
                    @if (g.vs_elo) { <span class="muted">{{ g.vs_elo }}</span> }
                    @if (g.event && g.event !== '?') { <br><span class="muted">{{ g.event }}</span> }
                    @if (speed(g.event ?? "")) { <span class="tag">{{ 'playerCard.blitzRapid' | translate }}</span> }</td>
                  <td class="muted opening">{{ moves(g.opening) }}</td>
                  <td class="num"><b>{{ g.score === null ? '–' : g.score === 0.5 ? '½' : g.score }}</b></td>
                </tr>
              }
            </table>
          }
          @if (c.accounts.length || canEdit() || token) {
            <h3>{{ 'playerCard.accountsTitle' | translate }}</h3>
            <lh-online-accounts class="acc" [fide]="accountsKey(c)" [accounts]="c.accounts" [canEdit]="canEdit()" [shareToken]="token"
                                (changed)="reloadCard()" />
            <p class="muted small-note">{{ 'playerCard.accountsNote' | translate }}</p>
          }
          }
          <p class="muted small-note spaced">@if (note(); as n) { {{ n }} } @else { {{ 'playerCard.sources' | translate }} }
            @if (c.online) { {{ 'playerCard.sourcesOnline' | translate }} }</p>
        }
      </div>
    </dialog>

    <ng-template #first let-s="s" let-names="names">
      @if (!s?.first?.length) { <p class="muted">{{ 'playerCard.noMoves' | translate }}</p> }
      @else {
        <table class="stats">
          @for (r of s.first; track r[0]) {
            @let opening = names?.[r[0]] ? (names[r[0]] | translate) : firstMove(names, r[0]);
            <tr><td class="opening-name" [title]="opening">{{ opening }}</td><td class="num">{{ pct(share(r[1], s.n)) }}</td>
              <td class="num muted">{{ cnt(r[1]) }}×</td><td class="num muted">{{ r[2] === null ? '' : ('playerCard.score' | translate: { p: pct(r[2]) }) }}</td></tr>
          }
        </table>
        @if (s.lines?.length) {
          <p class="muted sub">{{ 'playerCard.frequentLines' | translate }}</p>
          <table class="stats">
            @for (l of s.lines.slice(0, 4); track l[0]) {
              <tr><td>{{ moves(l[0]) }}</td><td class="num muted">{{ cnt(l[1]) }}×</td><td class="num muted">{{ l[2] === null ? '' : pct(l[2]) }}</td></tr>
            }
          </table>
        }
      }
    </ng-template>
  `,
  imports: [NgTemplateOutlet, TranslatePipe, OpeningTreeComponent, GameReplayComponent, OnlineAccountsComponent, TreeFilterBarComponent, TrainingLinesComponent],
})
export class PlayerCardComponent {
  private readonly api = inject(PLAYER_CARD_API);
  private readonly auth = inject(AuthService);
  readonly myGames = inject(MyGamesService);
  /** Online-Konten pflegen: Verwalter, nie über einen Teilen-Link. */
  readonly canEdit = signal(false);
  /** Abschnitt „Trainingslinien": die API bietet ihn an, jemand ist angemeldet, kein Teilen-Link. */
  readonly training = signal(false);
  /** Spielervorbereitung am Handy: Filter und Werkzeuge aufgeklappt (Vorgabe zu, z1-rk-prep-vorlauf). */
  readonly controlsOpen = signal(false);
  /** Spielervorbereitung am Handy: Werkzeuge (PGN, Eröffnungsbaum, Trainingslinien) hinter ⋮ aufgeklappt (z2-rk-prep-filter-aktionen). */
  readonly toolsOpen = signal(false);
  /** Als Teil einer Seite statt als Dialog darüber (Spielervorbereitung): ohne Abdunkeln, schließt nicht beim Klick daneben. */
  readonly inline = input(false);
  /** Eigener Hinweis zu den Quellen statt des LeagueHub-Textes. */
  readonly note = input<string | null>(null);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  readonly card = signal<PlayerCard | null>(null);
  readonly loading = signal(false);
  /** Fehler als Sprachschlüssel (`playerCard.*`), übersetzt im Template. */
  readonly error = signal<string | null>(null);
  readonly color = signal<'w' | 's' | null>(null);
  readonly board = signal<number | null>(null);
  readonly show = signal<Show>('b');
  readonly treeOpen = signal(false);
  /** Der gemerkte Filter (je Gerät, für alle Spieler) — gilt für Eröffnungsprofil und Baum (0.617.0). Den Zeitraum setzt jedes
   *  Öffnen auf die letzten 10 Jahre zurück (1.051.0); „Alle Jahre" gilt dann für diese Karte. */
  readonly filter = signal<TreeFilter>(openingTreeFilter(normalizeTreeFilter(readJson(localStore(), TREE_FILTER_KEY))));
  /** Was gefragt wird — ohne Online-Partien nur das Brett, ohne Brettpartien gleich online. */
  readonly active = computed(() => {
    const c = this.card();
    return effectiveTreeFilter(this.filter(), c?.n ?? 0, c?.online ?? 0);
  });
  /** Nur Brettpartien aller Jahre: das ist die gespeicherte Karte, ohne eigenen Abruf — ebenso, wenn alle Partien der Karte im
   *  gewählten Zeitraum liegen (die Vorgabe „letzte 10 Jahre" ändert dann nichts, 1.051.0). */
  readonly storedProfile = computed(() => {
    const f = this.active();
    return f.source === 'board' && (!f.years || withinPeriod(this.card()?.years, f.years));
  });
  /** Das Profil über gefilterte Partien (nur mit Filter). */
  readonly profile = signal<ProfileView | null>(null);
  readonly profileLoading = signal(false);
  readonly profileError = signal<string | null>(null);
  /** Was die Abschnitte zeigen: die Karte selbst oder das gefilterte Profil (`null` = wird geholt). */
  readonly sections = computed<PlayerCard | ProfileView | null>(() => this.storedProfile() ? this.card() : this.profile());
  private profileKey = '';
  /** Die gerade nachgespielte Partie (statt der Karte). */
  readonly replay = signal<{ pgn: string; flipped: boolean } | null>(null);
  /** Eingebettet (`inline`): Kennung des Verlaufseintrags der offenen Partie — „Zurück“ im Browser führt zur Karte statt von der Seite. */
  private gameEntry: string | null = null;
  /** Die zuletzt nachgespielte Partie: „Vorwärts“ zeigt sie wieder. */
  private lastReplay: { pgn: string; flipped: boolean } | null = null;
  /** `history.back()` ist unterwegs (wirkt erst mit `popstate`): kein zweites Mal, sonst ginge es von der Seite. */
  private leaving = false;
  /** Wo die angeklickte Zeile im Fenster stand, als die Partie aufging, und zu welcher Liste sie gehört. */
  private listPlace: { top: number; row: number; show: Show } | null = null;
  private readonly injector = inject(Injector);
  readonly replayLoading = signal(false);
  readonly replayError = signal<string | null>(null);
  /** „Zu meinen Partien" / „Partie teilen" läuft gerade bzw. was dabei herauskam. */
  readonly gameBusy = signal(false);
  readonly gameNote = signal<{ key: string; params?: Record<string, unknown>; err: boolean } | null>(null);
  /** Schon abgelegte Partien dieser Karte (PGN → Id in RookHub) — Teilen nach dem Ablegen fragt nicht noch einmal. */
  private readonly savedIds = new Map<string, number>();
  /** Die letzten Partien samt PGN — einmal je geöffneter Karte geholt. */
  private recentGames: RecentGame[] | null = null;
  /** Die letzten Partien JE FARBE (0.592.0): oben Weiß/Schwarz gewählt → die letzten acht dieser Farbe, samt PGN. */
  private readonly byColor = signal<Partial<Record<'w' | 's', RecentGame[]>>>({});
  /** Abruf der Farbe gescheitert (Codereview F3-010): eigener Zustand statt „keine Partien mit …“; die Farbe bleibt
   *  ungeladen, der nächste Wechsel auf sie fragt erneut. */
  readonly colorFailed = signal<Partial<Record<'w' | 's', boolean>>>({});
  /** Was die Liste zeigt: bei „Beide" die Liste der Karte, sonst die der Farbe (`null` = wird geholt). */
  readonly recentShown = computed<(RecentGame | NonNullable<PlayerCard['recent']>[number])[] | null>(() => {
    const c = this.card(), s = this.show();
    if (!c) return [];
    if (s === 'b') return c.recent ?? [];
    return this.byColor()[s] ?? null;
  });

  constructor() {
    // Seite verlassen, während eine Partie noch lädt: die späte Antwort legt dort keinen Verlaufseintrag mehr an.
    inject(DestroyRef).onDestroy(() => { this.seq++; });
    // Filter gesetzt: das Profil über die gefilterten Partien holen — je Karte und Filter einmal.
    effect(() => {
      const c = this.card(), f = this.active(), stored = this.storedProfile();
      if (!c || stored) return;
      const key = `${this.seq}:${JSON.stringify(f)}`;
      if (key === this.profileKey) return;
      this.profileKey = key;
      untracked(() => void this.loadProfile(this.key(c), f, key));
    });
    // Farbe gewählt (oder die Karte aus einer Brett-Zeile mit Farbe geöffnet): deren letzte Partien holen, einmal je Karte.
    effect(() => {
      const c = this.card(), s = this.show();
      if (c && s !== 'b' && !this.byColor()[s]) void this.loadColor(this.key(c), s);
    });
  }

  private readonly loadingColor = new Set<string>();

  private async loadProfile(fide: string, f: TreeFilter, key: string): Promise<void> {
    this.profileLoading.set(true);
    this.profileError.set(null);
    try {
      const p = await this.api.profile(fide, this.token, f);
      if (key === this.profileKey) this.profile.set(p);
    } catch {
      if (key === this.profileKey) this.profileError.set('playerCard.profileError');
    } finally {
      if (key === this.profileKey) this.profileLoading.set(false);
    }
  }

  setFilter(f: TreeFilter): void {
    this.filter.set(normalizeTreeFilter(f));
    writeJson(localStore(), TREE_FILTER_KEY, this.filter());   // nur eine Bequemlichkeit — scheitert still
  }

  private async loadColor(fide: string, color: 'w' | 's'): Promise<void> {
    const key = `${this.seq}:${color}`;
    if (this.loadingColor.has(key)) return;
    this.loadingColor.add(key);
    const my = this.seq;
    if (my === this.seq) this.colorFailed.update(m => ({ ...m, [color]: false }));
    try {
      const r = await this.api.recent(fide, this.token, color);
      if (my === this.seq) this.byColor.update(m => ({ ...m, [color]: r.games }));
    } catch {
      if (my === this.seq) this.colorFailed.update(m => ({ ...m, [color]: true }));
    } finally {
      this.loadingColor.delete(key);
    }
  }
  token: string | null = null;

  /**
   * Link „📷 Fotos" (2026-10-09): alle Fotos des Spielers auf der Liga-Foto-Seite; nicht über Teilen-Links und seit
   * 0.727.5 NUR für Admins (Live-Stand `AuthService.isAdminLive`) — sonst kein Link, kein Platzhalter.
   */
  photosUrl(name: string | null | undefined, host: string = location.hostname): string | null {
    return this.token || !this.auth.isAdminLive ? null : ligaFotosUrl(name, host);
  }
  /** Zählt die Öffnungen: eine späte Antwort für einen inzwischen anderen (oder geschlossenen) Spieler wird verworfen. */
  private seq = 0;

  readonly options: { k: Show; label: string }[] = [
    { k: 'w', label: 'playerCard.white' }, { k: 's', label: 'playerCard.black' }, { k: 'b', label: 'playerCard.both' },
  ];
  readonly OPENINGS_WHITE = OPENINGS_WHITE;
  readonly OPENINGS_VS_E4 = OPENINGS_VS_E4;
  readonly OPENINGS_VS_D4 = OPENINGS_VS_D4;
  /** Sprache der Karte: RookHub die der Oberfläche, LeagueHub deutsch (e1-rk-prep-card-german). */
  private readonly translate = inject(TranslateService, { optional: true });
  private get lang(): string { return cardLang(this.translate); }
  /** Zugfolge in den Figurenbuchstaben der Sprache. */
  moves(text: string | null | undefined): string { return cardSanText(text, this.lang); }
  /** Erster Zug ohne eigenen Eröffnungsnamen: „1.e4" mit Weiß, „1…d6" mit Schwarz; „gegen andere" bringt die Nummern mit. */
  firstMove(names: Record<string, string> | null, san: string): string {
    return this.moves(names === OPENINGS_WHITE ? `1.${san}` : names ? `1…${san}` : san);
  }
  pct(p: number): string { return cardPct(p, this.lang); }
  cnt(n: number | null | undefined): string { return cardCount(n ?? 0, this.lang); }
  date(d: string | null | undefined): string { return cardDate(d, this.lang); }
  readonly speed = (e: string) => SPEED.test(e || '');

  /** Öffnet die Karte; <paramref name="token"/> = Teilen-Link (dann ohne Anmeldung). Der Zeitraum beginnt wieder mit den letzten
   *  10 Jahren — außer <paramref name="keepPeriod"/> (dieselbe Karte neu geladen, z. B. die Spielervorbereitung nach „Alle Jahre"). */
  async open(fide: string, color: 'w' | 's' | null, board: number | null, token: string | null, keepPeriod = false): Promise<void> {
    this.token = token;
    if (!keepPeriod) this.filter.set(openingTreeFilter(this.filter()));
    this.canEdit.set(!token && this.api.accountsEditable !== false && this.auth.has('league.manage'));
    this.training.set(!token && !!this.api.trainingLines && this.auth.isLoggedIn);
    this.color.set(color);
    this.board.set(board);
    this.show.set(color ?? 'b');
    this.card.set(null);
    this.treeOpen.set(false);
    this.profile.set(null);
    this.profileError.set(null);
    this.profileLoading.set(false);
    this.forgetGame();
    this.replayLoading.set(false);
    this.replayError.set(null);
    this.gameNote.set(null);
    this.savedIds.clear();
    this.recentGames = null;
    this.byColor.set({});
    this.colorFailed.set({});
    this.error.set(null);
    this.loading.set(true);
    const my = ++this.seq;
    const d = this.dlg().nativeElement;
    if (!d.open) { if (this.inline()) d.show(); else d.showModal(); }
    try {
      const c = await this.api.card(fide, token);
      if (my === this.seq) this.card.set(c);
    } catch {
      if (my === this.seq) this.error.set('playerCard.notFound');
    } finally {
      if (my === this.seq) this.loading.set(false);
    }
  }

  close(): void {
    this.dlg().nativeElement.close();
  }

  /** Nach einer Änderung an den Online-Konten: Karte frisch (Konten, Stand des Abrufs, Partienzahl). */
  async reloadCard(): Promise<void> {
    const c = this.card();
    if (!c) return;
    const my = this.seq;
    try {
      const fresh = await this.api.card(this.key(c), this.token);
      if (my === this.seq) this.card.set(fresh);
    } catch { /* die alte Karte bleibt stehen */ }
  }

  onClosed(): void {
    this.seq++;
    this.card.set(null);
    this.forgetGame();
    this.replayLoading.set(false);
    this.loading.set(false);
  }

  /** Partie statt der Karte zeigen. Eingebettet bekommt sie einen Verlaufseintrag mit derselben Adresse (der Router bleibt stehen). */
  private showGame(game: { pgn: string; flipped: boolean }, row: number): void {
    this.gameNote.set(null);
    this.listPlace = { top: this.recentRow(row)?.getBoundingClientRect().top ?? 0, row, show: this.show() };
    this.lastReplay = game;
    this.replay.set(game);
    if (!this.inline()) return;
    this.leaving = false;
    this.gameEntry = `${Date.now()}-${Math.random()}`;
    history.pushState({ ...(history.state ?? {}), rhCardGame: this.gameEntry }, '');
  }

  /** Steht der Verlauf gerade auf dem Eintrag der offenen Partie? */
  private onGameEntry(): boolean {
    return this.gameEntry !== null && history.state?.rhCardGame === this.gameEntry;
  }

  private recentRow(i: number): HTMLElement | undefined {
    return this.dlg().nativeElement.querySelectorAll<HTMLElement>('table.recent tr')[i];
  }

  private leaveEntry(): void {
    if (this.leaving) return;
    this.leaving = true;
    history.back();
  }

  /** „Zurück zur Karte“: nimmt den Verlaufseintrag der Partie mit weg, geschlossen wird sie dann in {@link historyMoved}. */
  backToCard(): void {
    if (this.onGameEntry()) this.leaveEntry(); else this.closeGame();
  }

  /** Zurück/Vorwärts im Browser. */
  historyMoved(): void {
    this.leaving = false;
    if (this.onGameEntry()) { if (!this.replay() && this.card()) this.replay.set(this.lastReplay); }
    else if (this.gameEntry !== null) this.closeGame();
  }

  /** Wieder die Karte: die Zeile, von der die Partie kam, steht wo sie war — an ihr gemessen, nicht an der Rollhöhe, denn ein offener
   *  Eröffnungsbaum darüber entsteht neu und ist anfangs niedriger. */
  private closeGame(): void {
    if (!this.replay()) return;
    this.replay.set(null);
    const place = this.listPlace;
    if (!place || place.show !== this.show()) return;
    afterNextRender(() => {
      const row = this.recentRow(place.row);
      if (!row) return;
      row.focus({ preventScroll: true });
      const by = row.getBoundingClientRect().top - place.top;
      if (this.inline()) window.scrollBy(0, by); else this.dlg().nativeElement.scrollTop += by;
    }, { injector: this.injector });
  }

  /** Karte (neu) geladen oder geschlossen: die Partie ist weg, ihr Verlaufseintrag auch — ebenso einer von vor dem Neuladen der
   *  Seite. Erst nach einer laufenden Navigation. */
  private forgetGame(): void {
    const entry: unknown = this.inline() ? history.state?.rhCardGame : undefined;
    this.gameEntry = null;
    this.lastReplay = null;
    this.listPlace = null;
    this.replay.set(null);
    if (entry) setTimeout(() => { if (history.state?.rhCardGame === entry) this.leaveEntry(); });
  }

  /** Eine der letzten Partien nachspielen. Gefunden wird sie über Datum, Gegner und Farbe — die Liste zum Nachspielen
   * ist frisch gerechnet, die Karte kann älter sein. */
  async openGame(c: PlayerCard, i: number): Promise<void> {
    // Nach Farbe gefiltert: die Zeile bringt ihr PGN schon mit.
    const shown = this.recentShown()?.[i];
    if (shown && 'pgn' in shown && shown.pgn) {
      this.showGame({ pgn: shown.pgn, flipped: shown.color === 's' }, i);
      return;
    }
    const want = c.recent?.[i];
    if (!want || this.replayLoading()) return;
    const my = this.seq;
    this.replayError.set(null);
    if (!this.recentGames) {
      this.replayLoading.set(true);
      try {
        const r = await this.api.recent(this.key(c), this.token);
        if (my !== this.seq) return;
        this.recentGames = r.games;
      } catch {
        if (my === this.seq) this.replayError.set('playerCard.gameError');
        return;
      } finally {
        if (my === this.seq) this.replayLoading.set(false);
      }
    }
    const same = (g: RecentGame) => g.date === want.date && g.vs === want.vs && g.color === want.color;
    const list = this.recentGames;
    const hit = list[i] && same(list[i]) ? list[i] : list.find(same);
    if (!hit) { this.replayError.set('playerCard.gameGone'); return; }
    this.showGame({ pgn: hit.pgn, flipped: hit.color === 's' }, i);
  }

  /** In RookHubs „Meine Partien" legen und gleich dorthin springen (Wunsch 2026-09-28). */
  async toMyGames(pgn: string): Promise<void> {
    const id = await this.saveGame(pgn);
    if (id === null) return;
    this.gameBusy.set(true);
    this.gameNote.set({ key: 'playerCard.noteSaved', err: false });
    try {
      await this.myGames.open(id);
    } finally {
      this.gameBusy.set(false);
    }
  }

  /** Ablegen, Analyse anstoßen (eine vorhandene — etwa die der Vereinspartie — wird wiederverwendet) und auf RookHubs
   *  Partieseite springen: Bewertungskurve, Fehler, Zugklassen (Wunsch 2026-10-05). */
  async analyzeGame(pgn: string): Promise<void> {
    const id = await this.saveGame(pgn);
    if (id === null) return;
    this.gameBusy.set(true);
    this.gameNote.set({ key: 'playerCard.noteAnalyze', err: false });
    try {
      await this.myGames.analyze(id);
      await this.myGames.open(id);
    } finally {
      this.gameBusy.set(false);
    }
  }

  /** RookHubs öffentlichen Link zur Partie teilen: am Handy das Teilen-Blatt, sonst in die Zwischenablage. */
  async shareGame(pgn: string): Promise<void> {
    const id = await this.saveGame(pgn);
    if (id === null) return;
    this.gameBusy.set(true);
    try {
      const url = await this.myGames.shareUrl(id);
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
      if (typeof nav.share === 'function' && matchMedia('(pointer: coarse)').matches) {
        try {
          await nav.share({ url, title: this.translate?.instant('playerCard.shareTitle') ?? 'RookHub' });
          this.gameNote.set({ key: 'playerCard.shared', err: false });
          return;
        } catch (e) {
          if ((e as { name?: string })?.name === 'AbortError') return;     // im Teilen-Blatt abgebrochen
        }
      }
      // Der Link kommt erst nach zwei Server-Antworten: NICHT ungefragt in die Zwischenablage, sondern zeigen und mit
      // Knopf „Kopieren“ anbieten, der synchron im Klick schreibt (shared/clipboard.util.ts).
      this.gameNote.set({ key: 'playerCard.linkShown', params: { url }, err: false });
    } catch {
      this.gameNote.set({ key: 'playerCard.linkFailed', err: true });
    } finally {
      this.gameBusy.set(false);
    }
  }

  /** „Kopieren“ am gezeigten Partie-Link — synchron im Klick, reiner Text. */
  copyGameLink(url: string): void {
    void copyText(url).then(ok => { if (ok) this.gameNote.set({ key: 'playerCard.linkCopied', params: { url }, err: false }); });
  }

  private async saveGame(pgn: string): Promise<number | null> {
    const known = this.savedIds.get(pgn);
    if (known !== undefined) return known;
    this.gameBusy.set(true);
    this.gameNote.set(null);
    try {
      const id = await this.myGames.save(pgn);
      if (id === null) {
        this.gameNote.set({ key: 'playerCard.saveRejected', err: true });
        return null;
      }
      this.savedIds.set(pgn, id);
      return id;
    } catch {
      this.gameNote.set({ key: 'playerCard.saveFailed', err: true });
      return null;
    } finally {
      this.gameBusy.set(false);
    }
  }

  backdrop(ev: MouseEvent): void {
    if (!this.inline() && ev.target === this.dlg().nativeElement) this.close();
  }

  /** Womit die API den Spieler findet: `key`, sonst die FIDE-ID (LeagueHub). */
  key(c: PlayerCard): string {
    return c.key ?? c.fide;
  }

  /** Woran die Online-Konten hängen: die FIDE-ID, bei einem Ligaspieler ohne FIDE-ID sein n-Schlüssel (0.730.0). Der
   *  Schlüssel der Spielervorbereitung (Id im Bestand) ist KEIN Konten-Schlüssel. */
  accountsKey(c: PlayerCard): string {
    return c.fide || (c.key?.startsWith('n-') ? c.key : c.fide);
  }

  unsureAllowed(): boolean {
    return this.api.unsureAllowed?.() ?? true;
  }

  lastName(c: PlayerCard): string {
    return (c.name || '').split(',')[0] || (this.translate?.instant('playerCard.thePlayer') ?? '');
  }

  share(n: number, total: number): number {
    return total ? Math.round((100 * n) / total) : 0;
  }

  /** „Quelle 12, Quelle 8“, die Zahl fest an ihrer Quelle; leer ohne Angaben. */
  srcText(c: PlayerCard): string {
    const parts = Object.entries(c.src || {}).map(([k, v]) => `${this.srcName(k)}\xa0${this.cnt(v)}`);
    if (c.online) parts.push(`online\xa0${this.cnt(c.online)}`);                       // nur im Eröffnungsbaum gezählt
    return parts.join(', ');
  }

  /** Bekannte Kürzel des Servers beim Namen; alles andere steht, wie es heißt. */
  private srcName(source: string): string {
    const key = SOURCE_NAMES[source];
    return key && this.translate ? this.translate.instant(key) : source;
  }

  async download(c: PlayerCard): Promise<void> {
    let blob: Blob;
    try {
      blob = await this.api.pgn(this.key(c), this.token);
    } catch {
      this.error.set('playerCard.pgnError');
      return;
    }
    const name = `${(c.name || c.fide).split(',').map(x => x.trim()).join('_').replace(/[^\w\-äöüÄÖÜß]+/g, '')}_${c.fide || this.key(c)}.pgn`;
    if (!downloadBlob(blob, name)) this.error.set('playerCard.pgnError');
  }
}

/**
 * Adresse der Liga-Foto-Seite für einen Spieler (2026-10-09, Wunsch des Users: „für einen Spieler in LeagueHub einen
 * Fotobutton, der alle seine Fotos einblendet"). Die Seite liegt als `ligafotos.<Elterndomäne>` neben LeagueHub/RookHub
 * und filtert über `#spieler=<Name>` (Schreibweise „Nachname, Vorname" wie in den Aufstellungen). Nur auf Prod-Hosts:
 * Dev (`*-dev.…`), localhost und IP-Adressen haben keine Foto-Seite → `null`.
 */
export function ligaFotosUrl(name: string | null | undefined, host: string): string | null {
  const n = (name ?? '').trim();
  const parts = familyHost((host ?? '').toLowerCase()).split('.');
  if (!n || parts.length < 3 || parts[0].endsWith('-dev') || /^\d+$/.test(parts[parts.length - 1])) return null;
  return `https://ligafotos.${parts.slice(1).join('.')}/#spieler=${encodeURIComponent(n)}`;
}

/** Liegt die Spanne der Karte (`["2019", "2026"]`) ganz im Zeitraum der letzten <paramref name="years"/> Jahre? Grenze wie am
 *  Server: ab dem Jahr „heute − years" (Brettpartien kennen oft nur das Jahr). Ohne Spanne: nein. */
export function withinPeriod(span: readonly [string, string] | null | undefined, years: number, now = new Date()): boolean {
  const first = Number(span?.[0]);
  return Number.isFinite(first) && first > 0 && first >= now.getFullYear() - years;
}
