import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService, PrepareTarget } from '@rh/core/handoff.service';
import { localStore, readJson, readRaw, removeKey, sessionStore, writeJson, writeRaw } from '@rh/core/local-json-store';
import { ORG_SITE_URLS, crossSiteUrl } from '@rh/core/partner-site';
import { SITE_LOCATION } from '@rh/shared/moved-banner/moved-notice';
import { CarriedState, KID_PLAYING, packState, toBase64Url, unpackState } from './kids-move';
import { KidsProgressSync } from './kids-progress-sync.service';
import { STARS_FREE_KEY } from './kids-stars.store';

/** Die beiden Adressen — fest aus der Liste in `partner-site.ts`, nie aus einer mitgegebenen Adresse. */
const OLD_SITE = crossSiteUrl('kidhub')!;
const NEW_SITE = ORG_SITE_URLS.kidhub;

/** sessionStorage der neuen Adresse: Zufallswert, Seite und Zeitpunkt der laufenden Frage. */
const ASK_KEY = 'rh-kids-move-ask';
/** localStorage der neuen Adresse: mitgebrachter Stand liegt ohne Konto hier (`guest`) bzw. ging in ein Konto (`account`). */
const MOVED_KEY = 'rh-kids-moved-v1';
/** Laenger wird auf eine Antwort nicht gewartet (die alte Seite sichert vorher noch bis zu {@link SETTLE_MS}). */
const ASK_TTL_MS = 2 * 60_000;
/** So lange darf das Hochschicken von Ungesichertem den Wechsel aufhalten. */
const SETTLE_MS = 3_000;
/** So lange warten Frage und Uebernahme darauf, dass feststeht, wer angemeldet ist. */
export const LOGIN_WAIT_MS = 10_000;
/** … und auf das Ende des Ladens. */
const LOAD_WAIT_MS = 3_000;
/** Kommt die alte Seite bis dahin nicht, bleibt das Kind hier. */
export const OLD_SITE_WAIT_MS = 15_000;
/** Die Erfolgsmeldung geht von selbst, alle anderen bleiben bis zum Wegklicken. */
export const DONE_NOTICE_MS = 12_000;

/** Was die Huelle zeigt (`KidsMoveNoticeComponent`, Texte `kids.move.*`). */
export type KidsMoveNotice = 'done' | 'account' | 'unsynced' | 'tooBig' | 'failed' | 'waiting' | 'whose' | 'again';

interface Asked { nonce: string; path: string; at: number }
interface Answer { kind: string; packed: string }

/**
 * Nimmt den Spielstand OHNE Konto beim Wechsel kidhub.oberschmid.homes → kid.rookhub.org mit: er liegt nur im localStorage
 * der alten Adresse. Die neue Seite HOLT ihn, die alte schiebt ihn nicht — so kann niemand einem Kind einen fremden Stand
 * unterschieben:
 * <ol>
 *   <li>Der Knopf im Umzugshinweis haengt {@link Param} an ({@link prepare}).</li>
 *   <li>Die neue Seite wartet die Anmeldung ab (`HandoffService`), merkt sich einen Zufallswert im sessionStorage und
 *       schickt den Browser damit zur alten ({@link ask}).</li>
 *   <li>Die alte antwortet nur an die feste neue Adresse, im ANKER — der steht in keinem Zugriffsprotokoll.</li>
 *   <li>Die neue raeumt die Adresse sofort auf und nimmt den Stand nur mit dem passenden, frischen Zufallswert an, geprueft
 *       wie fremde Eingabe (`unpackState`) und ohne hier Gespieltes zu verkleinern (`KidsProgressSync.takeOver`).</li>
 * </ol>
 * Was einem Konto gehoert, geht nicht mit (es liegt im Konto; Ungesichertes wird vorher hochgeschickt), und die alte Adresse
 * behaelt alles. Ein Konto kann der Server nur vereinigen, nicht zuruecknehmen: uebernommen wird erst, wenn feststeht, wer
 * angemeldet ist, und in ein Konto nur nach „Gehoeren diese Sterne zu …?" (`whose`). Ging der Stand hier schon einmal in ein
 * Konto, fragt auch die Seite ohne Anmeldung nach (`again`). Jeder Schritt laeuft hoechstens einmal je Klick, ein Abbruch endet auf der normalen Seite.
 *
 * Nicht an `ORG_SISTERS_LIVE` gebunden: gefragt wird nur auf der neuen Adresse, ohne sie passiert auf der alten nichts.
 */
@Injectable({ providedIn: 'root' })
export class KidsMoveService {
  /** Merker in der Abfrage: „hol den Spielstand". */
  static readonly Param = 'kp';

  private readonly auth = inject(AuthService);
  private readonly handoff = inject(HandoffService);
  private readonly sync = inject(KidsProgressSync);
  private readonly origin = inject(SITE_LOCATION).origin;

  private readonly shown = signal<KidsMoveNotice | null>(null);
  /** Auf der alten Adresse fragt der Abgleich dasselbe (`KidsProgressSync.held`). */
  readonly notice = computed(() => this.shown() ?? (this.sync.held() ? 'whose' as const : null));
  /** Name des angemeldeten Kontos, fuer `whose`. */
  readonly name = signal('');
  /** Geprueft und noch nicht uebernommen: die Frage steht. */
  private offered: { state: CarriedState; userId: number | null } | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private askTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly back = (e: PageTransitionEvent) => { if (e.persisted) this.reload(); };

  constructor() {
    this.auth.currentUser$.pipe(takeUntilDestroyed()).subscribe(user => {
      this.name.set(user?.username ?? '');
      // Wer sich hier anmeldet, uebernimmt den mitgebrachten Stand wie hier Gespieltes.
      if (user && !user.impersonating && readRaw(localStore(), MOVED_KEY) === 'guest') writeRaw(localStore(), MOVED_KEY, 'account');
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.noticeTimer);
      clearTimeout(this.askTimer);
      window.removeEventListener('pageshow', this.back);
    });
  }

  /** Alte Adresse, vor dem Wechsel: Ungesichertes ins Konto, und nur wenn es etwas zu holen gibt, den Merker anhaengen. */
  readonly prepare: PrepareTarget = async target => {
    if (this.auth.isLoggedIn ? await this.sync.settle(SETTLE_MS) : this.sync.isEmpty && !this.sync.hasWaiting) return;
    target.searchParams.set(KidsMoveService.Param, '1');
  };

  /**
   * App-Start, statt `HandoffService.consumeIncoming` direkt: SYNCHRON vor der ersten Navigation, damit Merker und Anker
   * aus der Adresse sind, bevor der Router sie liest.
   */
  start(): void {
    const fragment = this.takeFragment();
    if (fragment?.kind === 'ask' && this.origin === OLD_SITE && /^[A-Za-z0-9_-]{43}$/.test(fragment.value)) {
      void this.answer(fragment.value);
      return;
    }
    const answer = this.origin === NEW_SITE ? this.receive(fragment?.kind === 'answer' ? fragment.value : null) : null;
    const login = this.handoff.consumeIncoming();
    if (answer) void this.handle(answer, login);
    // Erst hier: fragt die Anmeldung noch bei der alten Seite nach, hat sie die Adresse samt Merker schon gemerkt und
    // bringt ihn mit zurueck.
    if (this.takeParam() && this.origin === NEW_SITE) void this.askAfter(login);
  }

  /** „Nochmal" in der Meldung. */
  retry(): void { this.ask(); }

  dismiss(): void {
    if (this.notice() === 'whose' || this.notice() === 'again') void this.reply(false); else this.show(null);
  }

  /** Antwort auf `whose`/`again`. Bei Nein bleibt alles auf der alten Adresse liegen. */
  async reply(yes: boolean): Promise<void> {
    const offered = this.offered;
    this.offered = null;
    this.show(null);
    if (!offered) { this.sync.answerHeld(yes); return; }
    if (!yes) return;
    if (!await this.whoIsKnown()) { this.show('failed'); return; }
    // Inzwischen jemand anderes (oder niemand mehr) angemeldet: neu fragen.
    if ((this.auth.currentUser?.userId ?? null) === offered.userId) this.accept(offered.state); else this.offer(offered.state);
  }

  // --- neue Seite ---------------------------------------------------------------------------------------------------

  /** Wartet auf die Anmeldeuebergabe und den Abgleich einer uebernommenen Anmeldung: sonst gingen die Sterne in das Konto
   *  eines Kindes, das sich auf einer anderen Oberflaeche laengst abgemeldet hat. `false` = bleibt unklar. */
  private async whoIsKnown(login: Promise<unknown> = Promise.resolve()): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>(r => { timer = setTimeout(() => r(false), LOGIN_WAIT_MS); });
    const known = login.catch(() => false).then(() => this.handoff.leaving || this.handoff.sessionConfirmed());
    const result = await Promise.race([known, late]);
    clearTimeout(timer);
    return result;
  }

  private async askAfter(login: Promise<unknown>): Promise<void> {
    const known = await this.whoIsKnown(login);
    if (this.handoff.leaving) return;
    if (!known) { this.show('failed'); return; }
    // Vor dem Ende des Ladens ERSETZTE der Sprung diese Seite im Verlauf: stuende die alte Adresse nicht, fuehrte „Zurueck"
    // von der Fehlerseite des Browsers nicht hierher.
    if (document.readyState !== 'complete') {
      await new Promise<void>(r => { addEventListener('load', () => setTimeout(r), { once: true }); setTimeout(r, LOAD_WAIT_MS); });
    }
    // Inzwischen spielt das Kind: nicht wegreissen (ein Endlos-Lauf waere weg), danach steht „Nochmal" da.
    if (KID_PLAYING.test(location.pathname)) this.show('failed'); else this.ask();
  }

  private ask(): void {
    if (this.origin !== NEW_SITE || this.auth.currentUser?.impersonating) return;
    const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const asked: Asked = { nonce, path: location.pathname + location.search + location.hash, at: Date.now() };
    if (!writeJson(sessionStore(), ASK_KEY, asked)) { this.show('failed'); return; }
    this.show(null);
    clearTimeout(this.askTimer);
    this.askTimer = setTimeout(() => {
      this.stop();
      removeKey(sessionStore(), ASK_KEY);
      this.show('failed');
    }, OLD_SITE_WAIT_MS);
    // „Zurueck" auf diese Seite: aus dem Browser-Cache kaeme sie mit dem Stand von VOR der Uebernahme im Speicher und
    // schriebe ihn beim naechsten Zug ueber den neuen.
    window.addEventListener('pageshow', this.back);
    this.go(`${OLD_SITE}/#kp-ask=${nonce}`);
  }

  /** Antwort der alten Seite (`<Zufallswert>.<Art>[.<Stand>]`) — oder keine, obwohl gefragt war (Zurueck-Taste, Fehlerseite). */
  private receive(answer: string | null): Answer | null {
    const asked = readJson<Asked>(sessionStore(), ASK_KEY);
    removeKey(sessionStore(), ASK_KEY);
    if (!asked) return null;                     // nie gefragt: ein Anker ohne Frage ist untergeschoben
    const [nonce, kind, packed] = answer?.split('.') ?? [];
    const age = Date.now() - asked.at;
    if (nonce !== asked.nonce || !(age >= 0 && age < ASK_TTL_MS)) {
      if (answer !== null || age < ASK_TTL_MS) this.show('failed');
      return null;
    }
    if (typeof asked.path === 'string' && /^\/(?!\/)/.test(asked.path)) history.replaceState({}, '', asked.path);
    return { kind, packed: packed ?? '' };
  }

  private async handle({ kind, packed }: Answer, login: Promise<unknown>): Promise<void> {
    const state = kind === 's' ? await unpackState(packed) : null;
    const known = await this.whoIsKnown(login);
    if (this.auth.currentUser?.impersonating) return;
    switch (kind) {
      case 's': if (state && known) this.offer(state); else this.show('failed'); break;
      case 'n': break;                           // dort liegt nichts
      case 'a': if (!this.auth.isLoggedIn) this.show('account'); break;
      case 'w': this.show('waiting'); break;
      case 'u': this.show('unsynced'); break;
      case 'b': this.show('tooBig'); break;
      default: this.show('failed');
    }
  }

  private offer(state: CarriedState): void {
    const userId = this.auth.currentUser?.userId ?? null;
    if (userId === null && readRaw(localStore(), MOVED_KEY) !== 'account') { this.accept(state); return; }
    this.offered = { state, userId };
    this.show(userId === null ? 'again' : 'whose');
  }

  private accept(state: CarriedState): void {
    const result = this.sync.takeOver(state.progress);
    if (result === 'ok') writeRaw(localStore(), MOVED_KEY, this.auth.isLoggedIn ? 'account' : 'guest');
    if (state.free && result === 'ok' && !readJson(localStore(), STARS_FREE_KEY)) writeJson(localStore(), STARS_FREE_KEY, state.free);
    this.show(result === 'ok' ? 'done' : result === 'foreign' ? 'account' : 'failed');
  }

  // --- alte Seite ---------------------------------------------------------------------------------------------------

  private async answer(nonce: string): Promise<void> {
    const reply = await this.found().catch(() => 'x');
    this.hop(`${NEW_SITE}/#kp=${nonce}.${reply}`);
  }

  private async found(): Promise<string> {
    if (this.auth.isLoggedIn) return await this.sync.settle(SETTLE_MS) ? 'a' : 'u';
    const progress = this.sync.guestState;
    if (!progress) return !this.sync.isEmpty ? 'a' : this.sync.hasWaiting ? 'w' : 'n';
    const packed = await packState({ progress, free: readJson<CarriedState['free']>(localStore(), STARS_FREE_KEY) });
    if (packed === null) return 'b';
    this.sync.markHanded();
    return `s.${packed}`;
  }

  // --- Adresse ------------------------------------------------------------------------------------------------------

  private takeFragment(): { kind: 'ask' | 'answer'; value: string } | null {
    const m = /^#kp(-ask)?=(.*)$/.exec(location.hash);
    if (!m) return null;
    history.replaceState({}, '', location.pathname + location.search);
    return { kind: m[1] ? 'ask' : 'answer', value: m[2] };
  }

  private takeParam(): boolean {
    const url = new URL(location.href);
    if (!url.searchParams.has(KidsMoveService.Param)) return false;
    url.searchParams.delete(KidsMoveService.Param);
    history.replaceState({}, '', url.pathname + url.search + url.hash);
    return true;
  }

  private show(notice: KidsMoveNotice | null): void {
    clearTimeout(this.noticeTimer);
    this.shown.set(notice);
    if (notice === 'done') this.noticeTimer = setTimeout(() => this.shown.set(null), DONE_NOTICE_MS);
  }

  // Eigene Methoden, damit die Specs den Seitenwechsel abfangen koennen (wie in `HandoffService`).
  /** Neuer Verlaufseintrag: steht die alte Seite nicht, fuehrt „Zurueck" von der Fehlerseite hierher. */
  private go(url: string): void { location.href = url; }
  /** Ersetzt den Eintrag der alten Seite — „Zurueck" soll nicht in der Antwort landen. */
  private hop(url: string): void { location.replace(url); }
  private stop(): void { window.stop(); }
  private reload(): void { location.reload(); }
}
