import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslationObject, provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { inFrame } from '../../testing/phone-frame';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { BOT_DELAY_MS, EndgamePlayComponent } from './endgame-play.component';
import { SYNC_DELAY_MS } from './endgame-sync.service';
import { EndgamesComponent } from './endgames.component';
import { EndgameTables, tablesFor } from './endgame-tables';
import { EndgameTablesService } from './endgame-tables.service';

const KEY = 'rookhub_endgames_0';
const QUEEN = 'k7/8/2K5/2Q5/8/8/8/8 w - - 0 1';   // Db6 ist patt, Db5/Da5+ → Matt
/** Für ganze Partien und die Tabelle Läufer + Springer, die je Test neu entsteht: unter Last länger als die üblichen 5 s. */
const SLOW = 20_000;

describe('Endspieltrainer: Seiten', () => {
  let de: TranslationObject;
  const tables: EndgameTables = tablesFor('q');
  let load: jasmine.Spy;

  beforeAll(async () => { de = await loadTranslations('de'); });
  beforeEach(() => {
    localStorage.removeItem(KEY);
    load = jasmine.createSpy('load').and.resolveTo(tables);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        provideRouter([{ path: 'endgames', component: EndgamesComponent }, { path: 'endgames/:theme', component: EndgamePlayComponent }]),
        { provide: EndgameTablesService, useValue: { load } }],
    });
    applyTranslations('de', de);
  });
  afterEach(() => localStorage.removeItem(KEY));

  type Internals = { begin(s: { fen: string; shortest: number }): void };
  async function open(url = '/endgames/queen') {
    const h = await RouterTestingHarness.create();
    const cmp = await h.navigateByUrl(url, EndgamePlayComponent);
    await h.fixture.whenStable();
    h.detectChanges();
    return { h, cmp, f: h.fixture as ComponentFixture<unknown>, el: h.routeNativeElement! };
  }
  const setup = (cmp: EndgamePlayComponent, fen: string, shortest = 3) => (cmp as unknown as Internals).begin({ fen, shortest });
  const move = (f: ComponentFixture<unknown>, orig: string, dest: string) => {
    f.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance.moveMade.emit({ orig, dest });
    f.detectChanges();
  };
  const primaries = (el: HTMLElement) => Array.from(el.querySelectorAll('button.mat-mdc-unelevated-button')).map(b => b.className.match(/\b(new|same|back|critical)\b/)?.[1]);
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('zeigt eine Stellung mit dem Nutzer am Zug, noch ohne Zurücknehmen und ohne Primärknopf', async () => {
    const { el, cmp } = await open();
    expect(load).toHaveBeenCalledOnceWith('q');
    expect(el.querySelector('h1')!.firstChild!.textContent).toBe('König und Dame');
    expect(text(el.querySelector('.status'))).toBe('Du bist am Zug: Setz den schwarzen König matt.');
    expect(cmp.view()!.dests.size).toBeGreaterThan(0);
    expect(el.querySelector('.back')).toBeNull();
    expect(primaries(el)).toEqual([]);
  });

  it('Patt: erklärt es, markiert die verwehrten Felder und nimmt den Zug zurück; danach zählt das Matt nicht als Bestwert', async () => {
    const { el, cmp, f } = await open();
    setup(cmp, QUEEN, 2); f.detectChanges();
    move(f, 'c5', 'b6');
    expect(text(el.querySelector('.status h2 span'))).toBe('Remis durch Patt');
    expect(text(el.querySelector('.status p'))).toContain('keinen legalen Zug');
    expect(cmp.view()!.shapes.map(s => s.orig).sort()).toEqual(['a7', 'b7', 'b8']);
    expect(primaries(el)).toEqual(['back']);
    (el.querySelector('.back') as HTMLButtonElement).click(); f.detectChanges();
    expect(cmp.view()!.fen).toBe(QUEEN);
    expect(text(el.querySelector('.count'))).toContain('Zurückgenommen: 1');
    // Dc7?? wäre wieder patt; Db5, Ka7, Db7#
    move(f, 'c5', 'b5');
    await new Promise(r => setTimeout(r, BOT_DELAY_MS + 50)); f.detectChanges();
    expect(cmp.view()!.userToMove).toBeTrue();
    move(f, 'b5', 'b7');
    expect(cmp.view()!.end).toBe('mate');
    expect(Array.from(el.querySelectorAll('.numbers dd')).map(text)).toEqual(['2', '2']);
    expect(text(el.querySelector('.status'))).toContain('Zurückgenommene Züge: 1');
    expect(primaries(el)).toEqual(['new']);
    expect(cmp.progress()).toEqual({ solved: 1, best: null });
  }, SLOW);

  it('Matt ohne Zurücknehmen: Bestwert gespeichert, auf der Übersicht zu sehen', async () => {
    const { el, cmp, f, h } = await open();
    setup(cmp, 'k7/8/2K5/1Q6/8/8/8/8 w - - 0 1', 1); f.detectChanges();
    move(f, 'b5', 'b7');
    expect(text(el.querySelector('.status h2 span'))).toBe('Schachmatt!');
    expect(text(el.querySelector('.status'))).toContain('Das ist das kürzeste mögliche Matt.');
    expect(JSON.parse(localStorage.getItem(KEY)!).themes.queen).toEqual({ solved: 1, best: 0 });
    await h.navigateByUrl('/endgames', EndgamesComponent);
    const cards = Array.from(h.routeNativeElement!.querySelectorAll('.theme'));
    expect(cards.map(c => c.querySelector('a')!.getAttribute('href'))).toEqual(['/endgames/queen', '/endgames/rook', '/endgames/rooks', '/endgames/bishops', '/endgames/bishop-knight',
      '/endgames/duel/queen-rook', '/endgames/duel/rook-bishop', '/endgames/duel/rook-knight']);
    expect(Array.from(cards[0].querySelectorAll('app-endgame-progress .rh-dots > span')).map(text)).toEqual(['Gelöst: 1×', 'bestes Ergebnis: kürzestes Matt']);
    expect(text(cards[1].querySelector('app-endgame-progress'))).toBe('Noch nicht gelöst');
  });

  it('Läufer + Springer: vergebenes Matt steht sofort da; nach dem Figurverlust geht es bis vor den Fehler zurück', async () => {
    const { el, cmp, f } = await open();
    const c = cmp as unknown as { begin(s: unknown): void; tables: EndgameTables };
    c.tables = { ...c.tables, ...tablesFor('bn') };
    const fen = '8/3N4/8/k7/8/1B6/6K1/8 w - - 0 1';
    c.begin({ fen, shortest: 30 }); f.detectChanges();
    jasmine.clock().install();
    try {
      move(f, 'd7', 'c5'); jasmine.clock().tick(1000); f.detectChanges();
      expect(text(el.querySelector('.escaped'))).toBe('Nach 1. Sc5 ist kein Matt mehr zu erzwingen.');
      expect(el.querySelector('.critical')).withContext('„Zug zurücknehmen“ reicht').toBeNull();
      move(f, 'g2', 'g1'); jasmine.clock().tick(1000); f.detectChanges();
    } finally { jasmine.clock().uninstall(); }
    expect(cmp.view()!.end).toBe('material');
    expect(text(el.querySelector('.escaped'))).toContain('1. Sc5');
    expect(primaries(el)).toEqual(['critical']);
    expect(el.querySelector('.back')).not.toBeNull();
    (el.querySelector('.critical') as HTMLButtonElement).click(); f.detectChanges();
    expect(cmp.view()!.fen).toBe(fen);
  }, SLOW);

  it('50-Züge-Remis: Hauptknopf ist „Dieselbe Stellung noch einmal“, wie es der Text rät', async () => {
    const { el, cmp, f } = await open();
    setup(cmp, QUEEN.replace('0 1', '99 60')); f.detectChanges();
    move(f, 'c5', 'c4');
    expect(cmp.view()!.end).toBe('fifty');
    expect(primaries(el)).toEqual(['same']);
    expect(el.querySelectorAll('.same').length).toBe(1);
    expect(el.querySelector('.back')).not.toBeNull();
  });

  it('verschwindet der gedrückte Knopf, geht der Fokus auf die Lage, nicht auf die Zug-Eingabe', async () => {
    const { el, cmp, f } = await open();
    document.body.appendChild(f.nativeElement);
    for (const button of ['.back', '.same']) {
      setup(cmp, QUEEN); f.detectChanges();
      move(f, 'c5', 'b6');   // patt
      const b = el.querySelector(button) as HTMLButtonElement;
      b.focus(); b.click(); f.detectChanges(); await f.whenStable();
      expect(document.activeElement).withContext(button).toBe(el.querySelector('.status'));
    }
  });

  it('auch „Ab dem Fehler noch einmal“ führt den Fokus nach, während der Partie und am Ende', async () => {
    const { el, cmp, f } = await open();
    document.body.appendChild(f.nativeElement);
    const c = cmp as unknown as { begin(s: unknown): void; tables: EndgameTables };
    c.tables = { ...c.tables, ...tablesFor('bn') };
    const reply = async () => { await new Promise(r => setTimeout(r, BOT_DELAY_MS + 50)); f.detectChanges(); };
    for (const ended of [false, true]) {
      c.begin({ fen: '8/3N4/8/k7/8/1B6/6K1/8 w - - 0 1', shortest: 30 }); f.detectChanges();
      move(f, 'd7', 'c5'); await reply();   // vergibt das Matt
      if (ended) { move(f, 'g2', 'g1'); await reply(); }   // und verliert eine Figur
      else { cmp.view.update(v => ({ ...v!, lostMate: { ...v!.lostMate!, last: false } })); f.detectChanges(); }
      const b = el.querySelector('.critical') as HTMLButtonElement;
      expect(b.classList.contains('mat-mdc-unelevated-button')).withContext('Hauptknopf').toBe(ended);
      b.focus(); b.click(); f.detectChanges(); await f.whenStable();
      expect(document.activeElement).withContext(`Ende: ${ended}`).toBe(el.querySelector('.status'));
    }
  }, SLOW);

  it('Etappen stehen im Dokument hinter der Karte, sichtbar nur auf breiten, hohen Fenstern darüber', async () => {
    load.and.resolveTo(tablesFor('bn'));
    const { el } = await open('/endgames/bishop-knight');
    const above = (width: number, height: number) => inFrame(el, width, root => {
      const [card, stages] = ['.status-card', '.stages'].map(s => root.querySelector(s)!.getBoundingClientRect().top);
      return stages < card;
    }, height);
    expect(!!(el.querySelector('.status-card')!.compareDocumentPosition(el.querySelector('.stages')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTrue();
    expect([above(390, 844), above(844, 390), above(932, 430), above(1200, 844)]).toEqual([false, false, false, true]);
  }, SLOW);

  it('nicht gespeichert wird gesagt', async () => {
    const { el, cmp, f } = await open();
    setup(cmp, 'k7/8/2K5/1Q6/8/8/8/8 w - - 0 1', 1); f.detectChanges();
    spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');
    move(f, 'b5', 'b7');
    expect(text(el.querySelector('.warn'))).toContain('nicht gespeichert');
  });

  it('verlorene Dame ist Remis; „Dieselbe Stellung noch einmal“ stellt sie wieder auf und beginnt die Zählung neu', async () => {
    const { el, cmp, f } = await open();
    const fen = '8/8/8/3k4/8/8/4Q3/K7 w - - 0 1';
    setup(cmp, fen); f.detectChanges();
    move(f, 'e2', 'e5');
    expect(text(el.querySelector('.status'))).toContain('Der Bot zieht');
    await new Promise(r => setTimeout(r, BOT_DELAY_MS + 50)); f.detectChanges();
    expect(text(el.querySelector('.status h2 span'))).toBe('Remis: keine Figur mehr');
    (el.querySelector('.same') as HTMLButtonElement).click(); f.detectChanges();
    expect(cmp.view()!.fen).toBe(fen);
    expect(cmp.view()!.takebacks).toBe(0);
    expect(cmp.view()!.end).toBeNull();
  });

  it('die Knöpfe bleiben stehen, während der Bot zieht; breit bleibt unter der Lagezeile nichts leer', async () => {
    const { el, cmp, f } = await open();
    setup(cmp, QUEEN, 2); f.detectChanges();
    const at = (w: number, h: number) => inFrame(el, w, root => {
      const top = (s: string) => root.querySelector(s)!.getBoundingClientRect().top;
      const turn = root.querySelector('.turn')!;
      return { tops: [top('.actions .back'), top('.actions .new')], lines: Math.round(turn.getBoundingClientRect().height / parseFloat(getComputedStyle(turn.querySelector('span')!).lineHeight)) };
    }, h, true);
    const sizes = [[320, 640], [360, 740], [390, 844], [844, 390], [768, 1024], [1400, 900]];
    move(f, 'c5', 'b5');
    expect(text(el.querySelector('.turn'))).toBe('Der Bot zieht …');
    const bot = sizes.map(([w, h]) => at(w, h));
    await new Promise(r => setTimeout(r, BOT_DELAY_MS + 50)); f.detectChanges();
    expect(text(el.querySelector('.turn'))).toContain('Du bist am Zug');
    expect(el.querySelector('.escaped')).toBeNull();
    const mine = sizes.map(([w, h]) => at(w, h));
    expect(bot.map(x => x.tops)).toEqual(mine.map(x => x.tops));
    expect(mine[1].lines).withContext('360 px: der Text bricht um, sonst prüft der Test nichts').toBe(2);
    expect(bot[5].lines).withContext('breit').toBe(1);
  });

  it('Zurücknehmen und Neustart vor der Antwort halten den Bot an', async () => {
    const { cmp, f } = await open();
    setup(cmp, QUEEN); f.detectChanges();
    move(f, 'c5', 'b5'); cmp.takeBack();
    move(f, 'c5', 'b5'); cmp.samePosition();
    await new Promise(r => setTimeout(r, BOT_DELAY_MS + 50));
    expect(cmp.view()!.fen).toBe(QUEEN);
  });

  it('„Schwer“ gilt sofort, solange nicht gezogen wurde, sonst ab der nächsten Stellung', async () => {
    const { el, cmp, f } = await open();
    cmp.setHard(true); f.detectChanges();
    const king = () => cmp.view()!.fen.split(' ')[0].split('/').map(r => r.replace(/\d/g, d => '1'.repeat(+d)));
    const inCentre = () => [3, 4].some(r => [3, 4].some(c => king()[r][c] === 'k'));
    expect(inCentre()).toBeTrue();
    expect(JSON.parse(localStorage.getItem(KEY)!).hard).toBeTrue();
    setup(cmp, QUEEN); f.detectChanges();
    move(f, 'c5', 'b5');
    cmp.setHard(false); f.detectChanges();
    expect(cmp.view()!.sans.length).toBe(1);
    expect(text(el)).toContain('Gilt ab der nächsten Stellung.');
    cmp.newPosition(); f.detectChanges();
    expect(text(el)).not.toContain('Gilt ab der nächsten Stellung.');
  });

  it('gesperrte Felder: Kreuze auf dem Brett nur während der Partie, Einstellung bleibt', async () => {
    const { cmp, f, el } = await open();
    setup(cmp, QUEEN); f.detectChanges();
    expect(cmp.view()!.shapes).toEqual([]);
    cmp.setCovered(true); f.detectChanges();
    expect(cmp.view()!.shapes.map(s => s.orig)).toContain('b7');
    expect(cmp.view()!.shapes.every(s => !!s.customSvg)).toBeTrue();
    expect(JSON.parse(localStorage.getItem(KEY)!).covered).toBeTrue();
    expect(el.querySelector('.covered')).not.toBeNull();
  });

  it('nennt den Zug, der den König entwischen ließ, und nach dem Matt den ersten Zeitverlust', async () => {
    const { cmp, f, el } = await open();
    setup(cmp, QUEEN, 2); f.detectChanges();
    move(f, 'c6', 'd5');   // König geht weg: aus Matt in 2 wird ein langes
    await new Promise(r => setTimeout(r, BOT_DELAY_MS + 50)); f.detectChanges();
    expect(text(el.querySelector('.escaped'))).toContain('1. Kd5');
    expect(cmp.view()!.escaped!.to).toBeGreaterThanOrEqual(4);
    cmp.takeBack(); f.detectChanges();
    expect(el.querySelector('.escaped')).toBeNull();
  });

  it('Läufer + Springer: Etappe wählen, eigener Fortschritt, Zähler der 50-Züge-Regel, Tipp mit Ecken und Zugpfeil', async () => {
    load.and.resolveTo(tablesFor('bn'));
    const { cmp, f, el } = await open('/endgames/bishop-knight');
    expect(Array.from(el.querySelectorAll('mat-button-toggle')).map(text)).toEqual(['Ecke', 'W-Manöver', 'Freie Stellung']);
    expect(cmp.stage()).toBe('corner');
    expect(cmp.start()!.shortest).toBeLessThanOrEqual(10);
    expect(el.querySelector('.hard')).toBeNull();
    expect(text(el.querySelector('.fifty'))).toBe('50-Züge-Regel: verbleibende Züge: 50');
    (el.querySelectorAll('mat-button-toggle button')[1] as HTMLButtonElement).click(); f.detectChanges();
    expect(cmp.stage()).toBe('w');
    expect(cmp.start()!.shortest).toBeGreaterThanOrEqual(17);
    expect(JSON.parse(localStorage.getItem(KEY)!).stages).toEqual({ 'bishop-knight': 'w' });
    setup(cmp, '6k1/5N2/5K2/8/4B3/8/8/8 w - - 0 1', 19); f.detectChanges();
    cmp.setTip(true); f.detectChanges();
    const shapes = cmp.view()!.shapes;
    expect(shapes.filter(s => !s.dest).map(s => s.orig)).toEqual(['a8', 'h1']);
    // Jetzt ist der Läufer dran; der Springer auf f7 zieht im W-Manöver erst danach.
    expect(shapes.filter(s => s.dest).map(s => s.orig)).toEqual(['e4']);
    // Matt zählt nur für die Etappe.
    setup(cmp, 'k7/8/NK6/8/8/7B/8/8 w - - 0 1', 1); f.detectChanges();
    move(f, 'h3', 'g2');
    expect(cmp.view()!.end).toBe('mate');
    expect(Object.keys(JSON.parse(localStorage.getItem(KEY)!).themes)).toEqual(['bishop-knight-w']);
  }, SLOW);

  it('gescheiterte Berechnung: Meldung mit Wiederholen', async () => {
    load.and.rejectWith(new Error('kein Speicher'));
    const { el, cmp, f } = await open();
    expect(text(el.querySelector('app-load-error'))).toContain('nicht durchrechnen');
    load.and.resolveTo(tables);
    (el.querySelector('app-load-error .retry') as HTMLButtonElement).click();
    await f.whenStable(); f.detectChanges();
    expect(cmp.view()).not.toBeNull();
  });

  it('unbekanntes Thema führt auf die Übersicht', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/endgames/pawn');
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/endgames');
  });

  describe('mit Konto', () => {
    const URL = '/api/endgames/progress', OWN = 'rookhub_endgames_5';
    const clear = () => { localStorage.removeItem(OWN); localStorage.removeItem('rookhub_user'); };
    beforeEach(() => { clear(); localStorage.setItem('rookhub_user', JSON.stringify({ token: 'e30.e30.5', username: 'u5', userId: 5, isAdmin: false })); });
    afterEach(clear);
    const arrive = async (body: object) => {
      await new Promise(r => setTimeout(r, SYNC_DELAY_MS + 50));
      TestBed.inject(HttpTestingController).expectOne(URL).flush({ own: {}, others: {}, settings: {}, ...body });
    };

    it('der Stand vom Konto lässt die laufende Übung stehen: Anzeige sofort, Einstellungen ab der nächsten Stellung', async () => {
      load.and.resolveTo(tablesFor('bn'));
      const { cmp, el, f } = await open('/endgames/bishop-knight');
      const start = cmp.start(), fen = cmp.view()!.fen;
      await arrive({ others: { 'bishop-knight-corner': { solved: 4, best: 2 } }, settings: { 'bishop-knight': 'free', tip: 'on', covered: 'on', hard: 'on' } });
      f.detectChanges();
      expect(cmp.start()).toBe(start);
      expect([cmp.view()!.fen, cmp.stage(), cmp.tip(), cmp.covered(), cmp.hard()]).toEqual([fen, 'corner', false, false, false]);
      expect(text(el.querySelector('app-endgame-progress'))).toContain('Gelöst: 4×');
      cmp.newPosition(); f.detectChanges();
      expect([cmp.stage(), cmp.tip(), cmp.covered(), cmp.hard()]).toEqual(['free', true, true, true]);
      expect(cmp.start()).not.toBe(start);
    }, SLOW);

    it('eine eigene Wahl nach dem Eintreffen gilt weiter', async () => {
      load.and.resolveTo(tablesFor('bn'));
      const { cmp } = await open('/endgames/bishop-knight');
      await arrive({ settings: { 'bishop-knight': 'free' } });
      cmp.setStage('w');
      cmp.newPosition();
      expect(cmp.stage()).toBe('w');
    }, SLOW);

    it('meldet sich in einem anderen Tab ein anderes Konto an: die laufende Übung zählt fürs alte, alles Neue und jeder Schalter fürs neue', async () => {
      const NEXT = 'rookhub_endgames_6', entry = (k: string) => JSON.parse(localStorage.getItem(k) ?? '{}');
      localStorage.removeItem(NEXT);
      try {
        const { cmp, f } = await open();
        const mateIn1 = 'k7/8/2K5/1Q6/8/8/8/8 w - - 0 1';
        setup(cmp, mateIn1, 1); f.detectChanges();
        const session = JSON.stringify({ token: 'e30.e30.6', username: 'u6', userId: 6, isAdmin: false });
        localStorage.setItem('rookhub_user', session);
        window.dispatchEvent(new StorageEvent('storage', { key: 'rookhub_user', newValue: session }));
        cmp.setHard(true);
        cmp.setTip(true);
        cmp.setCovered(true);
        // setHard hat vor dem ersten Zug eine neue Stellung aufgestellt: sie gehört schon dem neuen Konto.
        expect([entry(OWN).hard, entry(OWN).tip, entry(OWN).covered]).toEqual([undefined, undefined, undefined]);
        expect([entry(NEXT).hard, entry(NEXT).tip, entry(NEXT).covered]).toEqual([true, true, true]);
        setup(cmp, mateIn1, 1); f.detectChanges();
        move(f, 'b5', 'b7');
        expect(entry(NEXT).themes).toEqual({ queen: { solved: 1, best: 0 } });
        expect(entry(OWN).themes).toBeUndefined();
      } finally { localStorage.removeItem(NEXT); }
    });

    it('Kontowechsel mitten in der Partie: ihr Matt zählt fürs alte Konto, „Dieselbe Stellung noch einmal“ fürs neue', async () => {
      const NEXT = 'rookhub_endgames_6', solved = (k: string) => JSON.parse(localStorage.getItem(k) ?? '{}').themes?.queen?.solved;
      localStorage.removeItem(NEXT);
      try {
        const { cmp, f } = await open();
        setup(cmp, 'k7/8/2K5/1Q6/8/8/8/8 w - - 0 1', 1); f.detectChanges();
        const session = JSON.stringify({ token: 'e30.e30.6', username: 'u6', userId: 6, isAdmin: false });
        localStorage.setItem('rookhub_user', session);
        window.dispatchEvent(new StorageEvent('storage', { key: 'rookhub_user', newValue: session }));
        cmp.setTip(true);
        move(f, 'b5', 'b7');
        expect([solved(OWN), solved(NEXT)]).toEqual([1, undefined]);
        cmp.samePosition(); f.detectChanges();
        expect(cmp.progress().solved).toBe(0);
        move(f, 'b5', 'b7');
        expect([solved(OWN), solved(NEXT)]).toEqual([1, 1]);
      } finally { localStorage.removeItem(NEXT); }
    });

    it('die Übersicht verträgt eine abgelaufene Anmeldung, wenn ein anderer Tab speichert', async () => {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      localStorage.setItem('rookhub_user', JSON.stringify({ token: `e30.${btoa(JSON.stringify({ exp }))}.5`, username: 'u5', userId: 5, isAdmin: false }));
      localStorage.setItem(OWN, JSON.stringify({ themes: { queen: { solved: 3, best: 1 } } }));
      const h = await RouterTestingHarness.create('/endgames');
      const first = () => text(h.routeNativeElement!.querySelector('app-endgame-progress'));
      h.detectChanges();
      expect(first()).toContain('Gelöst: 3×');
      spyOn(Date, 'now').and.returnValue((exp + 60) * 1000);
      window.dispatchEvent(new StorageEvent('storage', { key: OWN }));
      expect(() => h.detectChanges()).not.toThrow();
      expect(first()).toContain('Gelöst: 3×');
      expect(TestBed.inject(AuthService).currentUser).toBeNull();
      h.detectChanges();
      expect(first()).toContain('Noch nicht gelöst');
    });

    it('die Übersicht sagt, wenn das Konto dieses Gerät nicht mehr aufnimmt', async () => {
      const h = await RouterTestingHarness.create('/endgames');
      h.fixture.autoDetectChanges();
      expect(h.routeNativeElement!.querySelector('.account-full')).toBeNull();
      await arrive({ full: true });
      await h.fixture.whenStable();
      expect(text(h.routeNativeElement!.querySelector('.account-full'))).toContain('nur auf diesem Gerät');
    });

    it('die Übersicht zeigt den Stand vom Konto ohne Zutun, sobald er da ist', async () => {
      const h = await RouterTestingHarness.create('/endgames');
      h.fixture.autoDetectChanges();
      expect(text(h.routeNativeElement!.querySelector('app-endgame-progress'))).toContain('Noch nicht gelöst');
      await arrive({ others: { queen: { solved: 7, best: 0 }, 'queen-rook-strong-philidor': { solved: 2, best: 1 } } });
      await h.fixture.whenStable();
      expect(text(h.routeNativeElement!.querySelector('app-endgame-progress'))).toContain('Gelöst: 7×');
      expect(text(h.routeNativeElement!.querySelector('.duels app-endgame-progress'))).toContain('2×');
    });
  });

  it('d15: Übersicht — gemeinsame Textkante je Abschnitt, Fortschrittszeilen fluchten, Trennpunkt statt Doppelpunkt-Kette', async () => {
    localStorage.setItem(KEY, JSON.stringify({ themes: { 'bishop-knight-corner': { solved: 5, best: 1 } } }));
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/endgames');
    await h.fixture.whenStable(); h.detectChanges();
    const el = h.routeNativeElement!;
    const m = inFrame(el, 390, root => {
      const left = (e: Element) => Math.round(e.getBoundingClientRect().left);
      const tiles = Array.from(root.querySelectorAll('.theme')).map(t => ({ title: left(t.querySelector('h3')!), done: !!t.querySelector('.done'),
        lines: Array.from(t.querySelectorAll('app-endgame-progress > span')).map(left) }));
      return { sections: Array.from(root.querySelectorAll('.themes')).map(s => new Set(Array.from(s.querySelectorAll('h3')).map(left)).size), tiles, wide: root.scrollWidth > root.clientWidth };
    });
    expect(m.sections).toEqual([1, 1]);
    expect(m.wide).toBeFalse();
    const solved = m.tiles.filter(t => t.done);
    expect(solved.length).toBe(1);
    expect(solved[0].lines.length).toBeGreaterThan(1);
    expect(new Set(solved[0].lines).size).toBe(1);
    for (const t of m.tiles.filter(x => !x.done)) expect(t.lines.every(l => l === t.title)).toBeTrue();
    const parts = Array.from(el.querySelectorAll('app-endgame-progress:not(.open) > .rh-dots > span')).map(text);
    expect(parts.length).toBe(3);
    expect(parts[1]).toBe('Gelöst: 5×');
    expect(el.querySelector('app-endgame-progress:not(.open)')!.textContent).not.toContain('·');
  });

  it('d16: die Fortschrittszeile bricht nur zwischen den Angaben um', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/endgames');
    await h.fixture.whenStable(); h.detectChanges();
    const row = h.routeNativeElement!.querySelector<HTMLElement>('.duels app-endgame-progress')!;
    const [label, state] = Array.from(row.querySelectorAll<HTMLElement>('.rh-dots > span'));
    const lines = (e: HTMLElement) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return new Set(Array.from(r.getClientRects()).map(b => Math.round(b.top))).size;
    };
    row.style.width = Math.ceil(state.getBoundingClientRect().width + 12) + 'px';
    expect(state.getBoundingClientRect().top).toBeGreaterThan(label.getBoundingClientRect().top);
    expect(lines(state)).toBe(1);
  });
});
