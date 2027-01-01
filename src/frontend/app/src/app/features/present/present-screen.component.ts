import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EVENT_SOURCE_FACTORY } from '../../core/event-source';
import { publicOrigin } from '../../core/partner-site';
import { SanPipe } from '../../shared/chess/san.pipe';
import { isFullscreen, onFullscreenChange } from '../../shared/fullscreen/fullscreen.util';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { PresentFrame } from '../../shared/present/present-frame';
import { WindowMessage, windowChannel } from '../../shared/present/present-link';
import { boardArrows, moveSquares } from '../../shared/present/present-screen-board';
import { QrCodeComponent } from '../../shared/qr-code/qr-code.component';

interface Screen { id: string; code: string; codeExpiresAt: string }

/**
 * Was das Publikum sieht (`/present`, ohne Konto): als zweites Fenster (Kennung im Anker, Bilder über den BroadcastChannel) oder als
 * eigener Bildschirm, der erst einen Code zeigt und danach die Bilder vom Server bekommt. Steuern kann man hier nichts.
 */
@Component({
  selector: 'app-present-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective, ChessBoardComponent, QrCodeComponent],
  template: `
    @if (frame(); as f) {
      <div class="stage" [class.side]="f.notation || f.comment || f.eval || f.lines">
        @if (f.title || f.caption) {
          <h1>{{ f.title }}@if (f.title && f.caption) { · }<b>{{ f.caption ?? '' | san:'text' }}</b></h1>
        }
        <div class="row">
          <app-chess-board fullscreenMode="none" [fen]="f.fen" [flipped]="f.flipped" [lastMove]="last()" [arrows]="arrows()" />
          @if (f.notation || f.comment || f.eval || f.lines) {
            <div class="notes">
              @if (f.lines; as lines) {
                @if (f.depth) { <p class="depth">{{ 'games.live.depth' | translate: { depth: f.depth } }}</p> }
                <ol class="lines">@for (l of lines; track $index) { <li><b [class.black]="black(l.eval)">{{ l.eval }}</b> {{ l.san | san:'text' }}</li> }</ol>
              } @else if (f.eval) { <p class="eval">{{ f.eval }}</p> }
              @if (f.comment) { <p class="comment">{{ f.comment }}</p> }
              @if (f.notation) { <p class="moves">{{ f.notation | san:'text' }}</p> }
            </div>
          }
        </div>
      </div>
    } @else {
      <div class="wait">
        <h1>{{ 'present.screenTitle' | translate }}</h1>
        @if (local) {
          <p>{{ (ended() ? 'present.ended' : 'present.waiting') | translate }}</p>
        } @else if (paired()) {
          <p>{{ 'present.paired' | translate }}</p>
        } @else if (screen(); as s) {
          <p>{{ 'present.scan' | translate }}</p>
          <div class="qr"><app-qr-code [data]="connectUrl(s.code)" [width]="260" /></div>
          <p class="code" [attr.aria-label]="'present.code' | translate">{{ s.code.slice(0, 3) }} {{ s.code.slice(3) }}</p>
          <p class="how">{{ 'present.enter' | translate }}</p>
        } @else if (failed()) {
          <p role="alert">{{ 'present.offline' | translate }}</p>
        }
      </div>
    }
    @if (!full()) {
      <button mat-icon-button type="button" class="fs" (click)="fullscreen()" [appIconLabel]="'nav.fullscreen' | translate"><mat-icon>fullscreen</mat-icon></button>
    }
  `,
  styles: [`
    /* Immer dunkel: ein Beamer soll um das Brett herum kein Licht werfen (DESIGN 8). */
    :host { position: fixed; inset: 0; display: grid; place-items: center; overflow: hidden; background: #000; color: #e2e2e9; }
    h1 { margin: 0 0 1vh; font-size: min(5vh, 3.4vw); font-weight: 400; line-height: 1.25; text-align: center; max-width: 96vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row { display: flex; gap: 3vw; align-items: center; justify-content: center; }
    app-chess-board { flex: none; width: min(86vh, 94vw); }
    .side app-chess-board { width: min(86vh, 64vw); }
    .notes { width: 28vw; max-height: 86vh; overflow: hidden; font-size: 3vh; line-height: 1.4; overflow-wrap: anywhere; }
    .notes p { margin: 0 0 2vh; }
    .eval { font-weight: 700; font-size: 4vh; }
    .depth { font-size: 2.2vh; color: #b9b9c4; }
    .lines { list-style: none; margin: 0 0 2vh; padding: 0; }
    .lines li { margin-bottom: 1.2vh; }
    /* Wie im Engine-Feld der Seiten: Weiß besser hell, Schwarz besser dunkel. */
    .lines b { display: inline-block; min-width: 3.4em; margin-right: 0.3em; border-radius: 4px; text-align: center; font-variant-numeric: tabular-nums; background: #fff; color: #262421; }
    .lines b.black { background: #403e3b; color: #fff; }
    .comment { white-space: pre-line; }
    .wait { padding: 24px; text-align: center; font-size: max(16px, 2.6vh); }
    .wait p { margin: 0 0 2vh; }
    .qr { display: flex; justify-content: center; margin: 2vh 0; }
    .wait .code { font-size: min(14vh, 20vw); font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .how { color: #b9b9c4; }
    .fs { position: fixed; right: 8px; bottom: 8px; color: #b9b9c4; }
    @media (max-aspect-ratio: 1/1) {
      .row { flex-direction: column; gap: 2vh; }
      .side app-chess-board { width: min(94vw, 62vh); }
      .notes { width: 94vw; max-height: 26vh; font-size: max(16px, 2.2vh); }
    }
  `],
})
export class PresentScreenComponent {
  static readonly RetryMs = 3_000;
  static readonly Retries = 3;
  private readonly http = inject(HttpClient);
  private readonly newSource = inject(EVENT_SOURCE_FACTORY);

  /** Kennung des zweiten Fensters; ohne sie ein eigener Bildschirm. */
  readonly local = /^#w=([0-9a-f]{16})$/.exec(location.hash)?.[1] ?? null;
  readonly frame = signal<PresentFrame | null>(null);
  readonly screen = signal<Screen | null>(null);
  readonly paired = signal(false);
  readonly ended = signal(false);
  readonly failed = signal(false);
  readonly full = signal(isFullscreen(document.documentElement));
  protected readonly last = computed(() => moveSquares(this.frame()?.lastMove));
  protected readonly arrows = computed(() => boardArrows(this.frame()?.arrows));

  private channel?: BroadcastChannel;
  private source?: EventSource;
  private timer?: ReturnType<typeof setTimeout>;
  private retries = 0;
  private wake: WakeLockSentinel | null = null;

  constructor() {
    const offFull = onFullscreenChange(() => this.full.set(isFullscreen(document.documentElement)));
    const stayAwake = () => { if (document.visibilityState === 'visible') void this.stayAwake(); };
    const bye = () => this.post('bye');
    document.addEventListener('visibilitychange', stayAwake);
    window.addEventListener('pagehide', bye);
    inject(DestroyRef).onDestroy(() => {
      offFull();
      document.removeEventListener('visibilitychange', stayAwake);
      window.removeEventListener('pagehide', bye);
      bye();
      clearTimeout(this.timer);
      this.channel?.close();
      this.source?.close();
      void this.wake?.release().catch(() => undefined);
    });
    void this.stayAwake();
    if (this.local) this.listen(this.local); else this.create();
  }

  black(text: string): boolean { return /^#?-/.test(text); }

  connectUrl(code: string): string { return `${publicOrigin()}/present/connect#code=${code}`; }

  fullscreen(): void { void document.documentElement.requestFullscreen?.().catch(() => undefined); }

  // ---- zweites Fenster ----
  private listen(id: string): void {
    this.channel = new BroadcastChannel(windowChannel(id));
    this.channel.onmessage = (e: MessageEvent<WindowMessage>) => {
      const m = e.data;
      if (m.type === 'ping') this.post('hello');
      if (m.type === 'frame') this.frame.set(m.frame);
      if (m.type === 'end') { this.frame.set(null); this.ended.set(true); window.close(); }
    };
    this.post('hello');
  }

  private post(type: 'hello' | 'bye'): void { this.channel?.postMessage({ type }); }

  // ---- eigener Bildschirm ----
  private create(): void {
    this.source?.close();
    this.frame.set(null);
    this.paired.set(false);
    this.retries = 0;
    this.http.post<Screen>('/api/presentations/screens', {}).subscribe({
      next: s => {
        this.failed.set(false);
        this.screen.set(s);
        this.watch(s);
        // Ein abgelaufener Code stünde sonst weiter auf der Leinwand.
        this.later(Math.max(10_000, Date.parse(s.codeExpiresAt) - Date.now()), () => { if (!this.paired()) this.create(); });
      },
      error: () => { this.screen.set(null); this.failed.set(true); this.later(PresentScreenComponent.RetryMs, () => this.create()); },
    });
  }

  private watch(screen: Screen): void {
    const source = this.source = this.newSource(`/api/presentations/screens/${screen.id}/stream`);
    source.addEventListener('waiting', () => this.retries = 0);
    source.addEventListener('paired', () => { this.retries = 0; this.pairedNow(); });
    source.addEventListener('frame', e => {
      this.retries = 0;
      this.pairedNow();
      this.frame.set(JSON.parse((e as MessageEvent<string>).data) as PresentFrame);
    });
    source.addEventListener('end', () => this.create());
    source.onerror = () => {
      if (source.readyState !== EventSource.CLOSED || source !== this.source) return;   // sonst verbindet der Browser selbst neu
      source.close();
      this.later(PresentScreenComponent.RetryMs, () => {
        if (++this.retries > PresentScreenComponent.Retries) this.create(); else this.watch(screen);
      });
    };
  }

  private pairedNow(): void {
    if (this.paired()) return;
    this.paired.set(true);
    clearTimeout(this.timer);
  }

  private later(ms: number, run: () => void): void { clearTimeout(this.timer); this.timer = setTimeout(run, ms); }

  /** Der Bildschirm soll beim Vortrag nicht ausgehen. */
  private async stayAwake(): Promise<void> {
    try { this.wake = await navigator.wakeLock?.request('screen') ?? null; } catch { /* nicht erlaubt oder nicht vorhanden */ }
  }
}
