import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PHONE_QUERY } from '../../../shared/layout/wide-media';
import { StockfishService } from '../../puzzles/stockfish.service';
import { lineKeyFromSans } from '../repertoire-line-key.util';
import { RepertoireDecisionsComponent } from './repertoire-decisions.component';
import type { RepertoireDecisions } from './repertoire-decisions';

const game = (white: string, moves: string) => `[Event "T"]\n[White "${white}"]\n[Black "Offen"]\n\n${moves} *\n`;
const PGN = [game('Haupt', '1. e4 e5 2. Nf3 {gut} Nc6 3. Bb5'), game('Haupt 2', '1. e4 e5 2. Nf3 d6 3. d4'),
  game('Wien [Alternative 2.Nc3]', '1. e4 e5 2. Nc3 Bc5 3. f4')].join('\n');
const KEY = 'w|rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq', WIEN = lineKeyFromSans(['e4', 'e5', 'Nc3', 'Bc5', 'f4']);

describe('Seite „Entscheidungen“', () => {
  let http: HttpTestingController, harness: RouterTestingHarness, warn: jasmine.Spy;
  const el = () => harness.routeNativeElement as HTMLElement, all = (s: string) => [...el().querySelectorAll<HTMLElement>(s)];
  const settle = async () => { await harness.fixture.whenStable(); harness.detectChanges(); };

  async function open(query = '', decisions: RepertoireDecisions | null = null, pgn = PGN): Promise<RepertoireDecisionsComponent> {
    warn = jasmine.createSpy('warn');
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService(),
      provideRouter([{ path: 'repertoires/:id/decisions', component: RepertoireDecisionsComponent }]),
      { provide: StockfishService, useValue: { getEval: (fen: string) => Promise.resolve(fen.includes('5N2') ? '+0.3' : '-0.1') } },
      { provide: SnackbarService, useValue: { warn } }, { provide: ConfirmService, useValue: { ask: () => of(true) } },
    ] });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    const c = await harness.navigateByUrl('/repertoires/7/decisions' + query, RepertoireDecisionsComponent);
    harness.detectChanges();
    http.expectOne(r => r.url.endsWith('/training/lines')).flush([{ lineKey: WIEN, inPool: true }]);
    http.expectOne(r => r.url.endsWith('/training/config')).flush({ effective: [], user: [], repertoire: null, source: 'default', decisions });
    http.expectOne('/api/repertoires/7').flush({ name: 'Testrepertoire' });
    http.expectOne(r => r.url.includes('/7/pgn')).flush(pgn);
    await settle();
    return c;
  }
  const put = () => http.expectOne(r => r.method === 'PUT' && r.url === '/api/repertoires/7/training/decisions');

  it('Liste: offene Stellung mit Empfehlung; „Empfehlungen übernehmen“ speichert sie', async () => {
    const c = await open();
    expect(c.groups().map(g => [g.id, g.rows.length])).toEqual([['undecided', 1]]);
    expect(all('.moves b').map(b => b.textContent)).toEqual(['2.Nf3', '2.Nc3']);
    expect(all('.mark').length).toBe(1);
    el().querySelector<HTMLElement>('.take')!.click();
    const req = put();
    expect(req.request.body).toEqual({ choices: { [KEY]: 'g1f3' }, lines: {} });
    req.flush(null);
    await settle();
    expect(c.groups().map(g => g.id)).toEqual(['decided']);
    expect(c.counts()).toEqual({ lines: 3, rest: 1, later: 0 });
    expect(all('.moves .off').length).toBe(1);
    el().querySelector<HTMLElement>('.clear')!.click();
    expect(put().request.body).toEqual({ choices: {}, lines: {} });
  });

  it('Vergleich: Wahl, Ausnahme für eine Linie, zurücknehmen', async () => {
    const c = await open('?at=' + encodeURIComponent(KEY));
    expect(all('app-fork-option h2').map(h => h.textContent)).toEqual(['2.Nf3', '2.Nc3']);
    expect(all('app-fork-option .choose').map(b => b.classList.contains('mat-mdc-unelevated-button'))).withContext('empfohlen = gefüllt').toEqual([true, false]);
    await settle();
    expect(c.evaluations()).toEqual(['+0.3', '-0.1']);
    expect(all('.keep').length).toBe(0);
    all('app-fork-option .choose')[0].click();
    put().flush(null);
    await settle();
    expect([c.effect(), all('.mine').length, all('.keep').length]).toEqual([{ rest: 1, later: 0 }, 1, 1]);
    all('.keep button')[0].click();
    const keep = put();
    expect(keep.request.body).toEqual({ choices: { [KEY]: 'g1f3' }, lines: { [WIEN]: true } });
    keep.flush(null);
    await settle();
    expect(c.effect().rest).toBe(0);
    all('.keep button')[0].click();
    const back = put();
    expect(back.request.body.lines).withContext('entspricht wieder der Wahl').toEqual({});
    back.flush(null);
    await settle();
    el().querySelector<HTMLElement>('.undo')!.click();
    expect(put().request.body).toEqual({ choices: {}, lines: {} });
  });

  it('scheitert das Speichern, gilt der alte Stand weiter', async () => {
    const c = await open('?at=' + encodeURIComponent(KEY));
    c.choose('b1c3');
    c.choose('g1f3');   // gesperrt, solange gespeichert wird
    put().flush(null, { status: 500, statusText: 'x' });
    expect([c.choice(), warn.calls.count()]).toEqual([undefined, 1]);
  });

  it('Pfeiltasten blättern im Brett der Karte, die zuletzt dran war; Antwort antippen zeigt sie', async () => {
    const c = await open('?at=' + encodeURIComponent(KEY)), key = (k: string) => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k })); harness.detectChanges(); };
    key('ArrowRight');
    expect(c.cursors().map(x => x.move()?.san ?? '')).toEqual(['Nc6', '']);
    c.front.set(1);
    key('End');
    expect(c.cursors().map(x => x.move()?.san ?? '')).toEqual(['Nc6', 'f4']);
    all('app-fork-option')[0].querySelectorAll<HTMLElement>('.replies button')[1].click();
    await settle();
    expect(c.cursors()[0].move()?.san).toBe('d6');
  });

  it('Tasten für Varianten wie beim Lernen: ↓ in den Kommentar zum Zug, ←/→ bleiben darin, Esc zurück', async () => {
    const pgn = [game('Haupt', '1. e4 e5 2. Nf3 {Besser als 2. Bc4 Nf6 3. d3 oder 2. d4 exd4.} Nc6 3. Bb5 {Oder 3. Bc4 Bc5.}'), game('Wien', '1. e4 e5 2. Nc3 Bc5 3. f4')].join('\n');
    const c = await open('?at=' + encodeURIComponent(KEY), null, pgn), cursor = c.cursors()[0];
    const key = (k: string) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true }); window.dispatchEvent(e); harness.detectChanges(); return e.defaultPrevented; };
    const shown = () => all('.cmt-move.active').map(b => b.textContent!.trim());
    expect([key('ArrowUp'), key('Escape')]).withContext('ohne Variante bleiben sie der Seite').toEqual([false, false]);
    expect([key('ArrowDown'), shown().length, cursor.preview()?.lastMove]).toEqual([true, 1, ['f1', 'c4']]);
    key('ArrowRight');
    expect(cursor.preview()?.lastMove).toEqual(['g8', 'f6']);
    key('ArrowDown');
    expect(cursor.preview()?.lastMove).withContext('zweite Variante').toEqual(['d2', 'd4']);
    expect([key('Escape'), cursor.preview(), cursor.index()]).toEqual([true, null, -1]);
    key('ArrowRight'); key('ArrowRight');
    expect(cursor.move()?.san).toBe('Bb5');
    key('ArrowDown');
    expect(cursor.preview()?.lastMove).withContext('im Lesetext darunter').toEqual(['f1', 'c4']);
    expect(c.cursors()[1].preview()).withContext('nur die Karte, die dran ist').toBeNull();
  });

  it('Handy: Bretter als Reiter, nur die gewählte Karte, und die füllt ihren Platz', async () => {
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({ matches: q === PHONE_QUERY, media: q, addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {} /* so horcht das CDK; ohne die beiden brach der ganze Lauf ab */ }) as unknown as MediaQueryList);
    await open('?at=' + encodeURIComponent(KEY));
    const cards = all('app-fork-option'), room = el().querySelector<HTMLElement>('.compare')!;
    const shown = () => cards.map(c => getComputedStyle(c).display);
    expect(shown()).toEqual(['block', 'none']);
    // Ohne `display: block` war die Karte ein Inline-Element: halbe Spalte, Fußzeile über dem Text.
    for (const width of [390, 700]) {
      el().style.width = width + 'px';
      expect([cards[0].offsetWidth, cards[0].offsetHeight]).withContext(`${width}`).toEqual([room.clientWidth, room.clientHeight]);
      expect(cards[0].querySelector<HTMLElement>('.text')!.offsetWidth).withContext(`${width}`).toBeGreaterThan(room.clientWidth - 10);
    }
    expect(getComputedStyle(el().querySelector('.tabs')!).display).toBe('grid');
    all('.tabs button')[1].click();
    harness.detectChanges();
    expect(shown()).toEqual(['none', 'block']);
  });

  it('Durchgehen: „Nächste Entscheidung“ auch auf dem Weg vom Lernen, am Ende weiter durch das Entschiedene', async () => {
    const two = PGN + '\n' + [game('Sizilianisch', '1. e4 c5 2. Nf3 d6'), game('Alapin', '1. e4 c5 2. c3 d5')].join('\n');
    const c = await open('', null, two), [a, b] = c.data()!.forks, next = () => el().querySelector<HTMLElement>('.footer button.next');
    c.open(a);
    await settle();
    expect(next()!.textContent).toBe('repertoire.decisions.next');
    await harness.navigateByUrl(`/repertoires/7/decisions?from=learn&at=${encodeURIComponent(a.key)}`);
    await settle();
    expect(el().querySelector('.footer a')!.textContent).toBe('repertoire.decisions.continueLearning');
    next()!.click();
    await settle();
    expect([c.fork(), c.fromLearn()]).toEqual([b, true]);
    for (const f of [b, a]) {
      c.open(f);
      await settle();
      c.choose(f.options[0].move);
      put().flush(null);
      await settle();
    }
    expect(c.next()).withContext('alles entschieden').toBe(b);
    expect(next()!.classList).toContain('mat-mdc-unelevated-button');
    next()!.click();
    await settle();
    expect([c.fork(), next()]).toEqual([b, null]);
  });

  it('Handy, vom Lernen her: „Nächste Entscheidung“ statt „Weiter lernen“, sonst rutscht sie aus dem Bild', async () => {
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({ matches: q === PHONE_QUERY, media: q, addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {} /* so horcht das CDK; ohne die beiden brach der ganze Lauf ab */ }) as unknown as MediaQueryList);
    const c = await open(`?from=learn&at=${encodeURIComponent(KEY)}`);
    const shown = () => all('.footer .next, .footer a').map(b => b.textContent);
    expect(shown()).withContext('nichts mehr danach').toEqual(['repertoire.decisions.continueLearning']);
    spyOn(c, 'next').and.returnValue(c.fork());
    c.decisions.set({ choices: { [KEY]: 'g1f3' }, lines: {} });
    harness.detectChanges();
    expect(shown()).toEqual(['repertoire.decisions.next']);
  });

  it('nur ein Zug je Stellung: Leerzustand', async () => {
    await open('', null, game('a', '1. e4 e5 2. Nf3'));
    expect(el().querySelector('.empty-state')).not.toBeNull();
    expect(el().querySelector('.walk')).toBeNull();
  });
});
