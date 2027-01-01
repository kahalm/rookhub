import { Directive, InjectionToken, Injector, computed, inject, input, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { HandoffService, PrepareTarget } from '../../core/handoff.service';
import { LEGAL_SITE } from '../../core/legal-site';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { ORG_SISTERS_LIVE, ORG_SITE_URLS, Surface, isProdSite, movedSiteUrl } from '../../core/partner-site';
import { PwaInstallService, isStandaloneDisplay } from '../../core/pwa-install.service';

/** Eigene Adresse; Specs setzen eine andere ein. */
export const SITE_LOCATION = new InjectionToken<Pick<Location, 'origin' | 'search'>>('SITE_LOCATION', {
  providedIn: 'root', factory: () => location,
});
/** Der Schalter {@link ORG_SISTERS_LIVE}; Specs prüfen beide Stellungen. */
export const SISTERS_LIVE = new InjectionToken<boolean>('SISTERS_LIVE', { providedIn: 'root', factory: () => ORG_SISTERS_LIVE });

/** Weggeklickt: so lange bleibt der Hinweis auf diesem Gerät aus. */
export const MOVED_BANNER_PAUSE_MS = 14 * 24 * 60 * 60_000;
export const MOVED_BANNER_KEY = 'rookhub_moved_dismissed_at';

const SITE_NAMES: Readonly<Record<Surface, string>> = {
  rookhub: 'RookHub', turnier: '', leaguehub: 'LeagueHub', kidhub: 'KidHub', clubhub: 'ClubHub',
};

/**
 * Gemeinsamer Teil des Umzugshinweises aller fünf Oberflächen („… ist umgezogen“): wann er steht, welche Adresse er nennt,
 * Wegklicken und Wechsel. Darstellung: {@link MovedBannerComponent} (Material: RookHub, Turnierseite) und
 * {@link MovedStripComponent} (LeagueHub, KidHub, ClubHub).
 *
 * Statt einer Weiterleitung (Wunsch des Users 31.12.2026): ältere Installationen brauchen die alten Adressen weiter, und
 * Offline-Inhalte und Spielstand liegen dort. Er steht nur auf der alten Adresse — bei den Schwesterseiten erst mit
 * {@link ORG_SISTERS_LIVE} —, nicht in der installierten App (die neue Adresse zeigte dort eine Adressleiste) und nicht während
 * „Als Nutzer ansehen“. Vorschau auf Dev und lokal: `?moved=1` (der Knopf führt dann ohne Anmeldung auf die neue Startseite).
 */
@Directive()
export abstract class MovedNotice {
  /** Seiten ohne Hinweis (geteilte Links, Live-Bretter, mitten im Spiel), geprüft am Router-Pfad. */
  readonly hiddenOn = input<RegExp | null>(null);
  /** Ergänzt die Zieladresse vor dem Wechsel, siehe {@link HandoffService.jumpToNewAddress}. */
  readonly prepareTarget = input<PrepareTarget>();

  private readonly injector = inject(Injector);
  private readonly handoff = inject(HandoffService);
  private readonly site = inject(SITE_LOCATION);
  protected readonly surface: Surface = inject(LEGAL_SITE).kind ?? 'rookhub';

  /** Als Signal: die Hülle bleibt beim An- und Abmelden stehen, der Satz muss trotzdem mitgehen. */
  private readonly user = toSignal(inject(AuthService).currentUser$, { initialValue: null });
  /** Erst nach der ersten Navigation bekannt — vorher stünde „/“ da und der Hinweis blitzte auf einer Teilen-Seite auf. */
  private readonly url = toSignal(this.router().events.pipe(
    filter((e): e is NavigationEnd => e instanceof NavigationEnd), map((e): string | null => e.urlAfterRedirects)),
    { initialValue: this.router().navigated ? this.router().url : null });
  /** Den Dienst nur in RookHub: er fängt das Installationsangebot des Browsers ab, das die Schwesterseiten nirgends zeigen. */
  private readonly installed = this.surface === 'rookhub' ? inject(PwaInstallService).isInstalled : signal(isStandaloneDisplay());

  private readonly preview = !isProdSite(this.site.origin) && new URLSearchParams(this.site.search).get('moved') === '1';
  private readonly target = movedSiteUrl(this.site.origin, inject(SISTERS_LIVE)) ?? (this.preview ? ORG_SITE_URLS[this.surface] : null);
  private readonly dismissed = signal(!this.preview && this.pausedUntil() > Date.now());

  protected readonly busy = signal(false);
  protected readonly visible = computed(() => !!this.target && !this.installed() && !this.dismissed()
    && !this.user()?.impersonating && !this.hiddenHere());
  /** Platzhalter der Texte: Name der Oberfläche und ihre neue Adresse. */
  protected readonly params = { site: SITE_NAMES[this.surface], address: this.target ? new URL(this.target).hostname : '' };
  protected readonly titleKey = this.surface === 'kidhub' ? 'kids.moved.title'
    : this.surface === 'turnier' ? 'app.moved.titleTournament' : 'app.moved.title';
  protected readonly textKey = computed(() => this.surface === 'kidhub' ? 'kids.moved.text'
    : !this.user() ? 'app.moved.text'
      : this.surface === 'rookhub' ? 'app.moved.textSignedIn' : 'app.moved.textStay');
  protected readonly goKey = this.surface === 'kidhub' ? 'kids.moved.go' : 'app.moved.go';

  /** Offline Gelöstes liegt nur auf dieser Adresse — vor dem Wechsel noch abschicken (höchstens 3 s warten). */
  async go(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const queue = this.injector.get(OfflineQueueService);
      if (queue.pendingCount() > 0) await queue.flushAndWait(3000);
      await this.handoff.jumpToNewAddress(undefined, { surface: this.surface, prepare: this.prepareTarget() });
    } finally {
      this.busy.set(false);
    }
  }

  dismiss(): void {
    writeRaw(localStore(), MOVED_BANNER_KEY, String(Date.now()));
    this.dismissed.set(true);
  }

  private router(): Router { return this.injector.get(Router); }

  private hiddenHere(): boolean {
    const pattern = this.hiddenOn();
    const url = this.url();
    return !!pattern && (url === null || pattern.test(url.split(/[?#]/)[0]));
  }

  private pausedUntil(): number {
    const at = Number(readRaw(localStore(), MOVED_BANNER_KEY));
    return at > 0 && at <= Date.now() ? at + MOVED_BANNER_PAUSE_MS : 0;
  }
}
