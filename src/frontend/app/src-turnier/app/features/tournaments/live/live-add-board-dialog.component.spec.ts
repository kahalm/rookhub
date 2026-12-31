import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { AddBoardDialogData, LiveAddBoardDialogComponent } from './live-add-board-dialog.component';
import { ExternalRoundView } from './live-boards.models';
import { useRealTranslations } from '@rh/testing/real-translations';

const WM: ExternalRoundView = {
  roundId: 'fnmEB1kH', roundName: 'Game 3', tourName: 'FIDE World Championship 2026', url: 'https://lichess.org/broadcast/-/-/fnmEB1kH',
  ongoing: true, finished: false, gameId: 'RD8sbYw1',
  games: [{ id: 'RD8sbYw1', white: 'Gukesh D', black: 'Carlsen, Magnus', whiteTitle: 'GM', blackTitle: 'GM', whiteElo: 2780, blackElo: 2830, result: '*' }],
};

/** „Brett hinzufügen“ (1.025.0): Suche in der Runde, Lichess-Link prüfen und laden, Partie-Link wählt seine Partie gleich aus. */
describe('LiveAddBoardDialogComponent', () => {
  let fixture: ComponentFixture<LiveAddBoardDialogComponent>;
  let http: HttpTestingController;
  let close: jasmine.Spy;

  async function setup(data: AddBoardDialogData): Promise<void> {
    close = jasmine.createSpy('close');
    await TestBed.configureTestingModule({
      imports: [LiveAddBoardDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: data }, { provide: MatDialogRef, useValue: { close } }],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(LiveAddBoardDialogComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
  }

  const rows = [
    { key: '2.1', board: 1, white: 'Muster, Max', black: 'Gast, Erster', match: 'SK Absam – SK Wörgl' },
    { key: '2.2', board: 2, white: 'Zweiter, Gast', black: 'Muster, Moritz', match: 'SK Absam – SK Wörgl' },
    { key: '3.1', board: 1, white: 'Huber, Anna', black: 'Berger, Eva', match: 'Innsbruck – Kufstein' },
  ];

  it('Suche nach Spieler (Reihenfolge egal) oder Begegnung, Antippen schaltet um, Fertig gibt die Auswahl zurück', async () => {
    await setup({ rows, added: ['2.2'], ext: [] });
    const c = fixture.componentInstance;
    c.query.set('anna huber');
    expect(c.shownRows().map(r => r.key)).toEqual(['3.1']);
    c.query.set('kufstein');
    expect(c.shownRows().map(r => r.key)).toEqual(['3.1']);
    c.toggleAdd('3.1');
    c.toggleAdd('2.2');
    c.done();
    expect(close).toHaveBeenCalledWith({ added: ['3.1'], ext: [] });
  });

  it('ohne Bretter der Runde (kein Filter) nur das Link-Feld', async () => {
    await setup({ rows: [], added: [], ext: [] });
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.ab-head').length).toBe(1);
  });

  it('ungültiger Link: Fehler im Browser, keine Anfrage', async () => {
    await setup({ rows: [], added: [], ext: [] });
    const c = fixture.componentInstance;
    c.link.set('https://example.com/broadcast/x/game-3/fnmEB1kH');
    c.lookup();
    expect(c.linkError()).toBe('apiErrors.live_invalid_url');
    http.expectNone(() => true);
  });

  it('Partie-Link: lädt die Runde und wählt genau diese Partie aus', async () => {
    await setup({ rows: [], added: [], ext: [] });
    const c = fixture.componentInstance;
    c.link.set('https://lichess.org/broadcast/fide-world-chess-championship-2026/game-3/fnmEB1kH/RD8sbYw1');
    c.lookup();
    http.expectOne(r => r.url === '/api/live-boards/external').flush(WM);
    await fixture.whenStable();
    expect(c.ext()).toEqual(['fnmEB1kH.RD8sbYw1']);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('FIDE World Championship 2026 · Game 3');
    c.done();
    expect(close).toHaveBeenCalledWith({ added: [], ext: ['fnmEB1kH.RD8sbYw1'] });
  });

  // UI-Sweep 2026-11-30 (d12-t-add-dialog-load-feedback-below-fold-en): Spinner am Knopf, Ergebnis in Sicht, Bestätigung der Partie
  it('während des Ladens Spinner am Knopf; danach Ergebnis in Sicht geholt und „✓ Partie ausgewählt“', async () => {
    await setup({ rows: [], added: [], ext: [] });
    const c = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    const scroll = spyOn(Element.prototype, 'scrollIntoView');
    c.link.set('https://lichess.org/broadcast/fide-world-chess-championship-2026/game-3/fnmEB1kH/RD8sbYw1');
    c.lookup();
    await fixture.whenStable();
    expect(el.querySelector('.ab-load mat-progress-spinner')).not.toBeNull();
    http.expectOne(r => r.url === '/api/live-boards/external').flush(WM);
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    expect(el.querySelector('.ab-load mat-progress-spinner')).toBeNull();
    expect(scroll).toHaveBeenCalled();
    expect(scroll.calls.mostRecent().object as unknown).toBe(el.querySelector('.ab-result'));
    expect(c.picked()).toBe('Gukesh D – Carlsen, Magnus');
    expect(el.querySelector('.ab-picked')).not.toBeNull();
  });

  it('Serverfehler mit Code: übersetzter Text', async () => {
    await setup({ rows: [], added: [], ext: [] });
    const c = fixture.componentInstance;
    c.link.set('https://lichess.org/broadcast/x/game-3/fnmEB1kH/Missing1');
    c.lookup();
    http.expectOne(r => r.url === '/api/live-boards/external')
      .flush({ message: 'x', code: 'live_ext_game_not_found' }, { status: 404, statusText: 'Not Found' });
    expect(c.linkError()).toBe('x');                       // ohne geladene Sprachdatei: message (sonst apiErrors.…)
    expect(c.round()).toBeNull();
  });

  // 1.040.0: chess.com-Übertragung — gleicher Dialog, Kennungen „cc~event~runde.partie-slug“, Herkunft in der Liste.
  it('chess.com-Partie-Link: lädt die Runde und wählt die Partie aus; chess.com nicht erreichbar → eigener Code', async () => {
    await setup({ rows: [], added: [], ext: ['fnmEB1kH.RD8sbYw1'] });
    const c = fixture.componentInstance;
    const round = 'cc~2026-xtx-markets-london-chess-classic-lcc-swiss~02';
    c.link.set('https://www.chess.com/events/2026-xtx-markets-london-chess-classic-lcc-swiss/02/Verma_Aditya-Zwirs_Nico');
    c.lookup();
    const req = http.expectOne(r => r.url === '/api/live-boards/external');
    expect(req.request.params.get('url')).toContain('chess.com/events/');
    req.flush({
      roundId: round, roundName: 'Round 2', tourName: 'LCC Swiss', url: 'https://www.chess.com/events/2026-xtx-markets-london-chess-classic-lcc-swiss/games',
      ongoing: true, finished: false, gameId: 'Verma_Aditya-Zwirs_Nico',
      games: [{ id: 'Verma_Aditya-Zwirs_Nico', white: 'Verma, Aditya', black: 'Zwirs, Nico', whiteTitle: null, blackTitle: 'IM', whiteElo: 2162, blackElo: 2442, result: '*' }],
    } satisfies ExternalRoundView);
    await fixture.whenStable();
    expect(c.ext()).toEqual(['fnmEB1kH.RD8sbYw1', `${round}.Verma_Aditya-Zwirs_Nico`]);
    expect(c.canAddExt(round)).toBeTrue();                 // dieselbe Runde kostet keinen neuen Platz
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('LCC Swiss · Round 2');

    c.link.set('https://www.chess.com/events/2026-fide-chess-world-championship');
    c.lookup();
    http.expectOne(r => r.url === '/api/live-boards/external')
      .flush({ message: 'down', code: 'live_chesscom_unavailable' }, { status: 503, statusText: 'Service Unavailable' });
    expect(c.linkError()).toBe('down');
  });

  it('chess.com-Seite ohne Event: Fehler im Browser, keine Anfrage', async () => {
    await setup({ rows: [], added: [], ext: [] });
    const c = fixture.componentInstance;
    c.link.set('https://www.chess.com/play/online');
    c.lookup();
    expect(c.linkError()).toBe('apiErrors.live_invalid_url');
    http.expectNone(() => true);
  });

  // UI-Sweep 2026-12-14 (d13-t-live-dialog-kaestchen-abgeschnitten / -scroll-ohne-hinweis / -ergebnis-roh)
  it('320 px: Kästchen bleibt 24 px, Schatten am Dialog, „Laden“ neben dem Feld, Ergebnis als ½–½, geladene Runde ohne eigene Höhe', async () => {
    await setup({ rows: [{ key: '2.1', board: 1, white: 'Langername-Doppelname, Maximilian', black: 'Gastspielerin, Alexandra-Katharina', match: 'Schachklub Absam – SK Wörgl' }], added: [], ext: [] });
    const el = fixture.nativeElement as HTMLElement;
    el.style.cssText = 'display: block; width: 320px';
    document.body.appendChild(el);
    try {
      const c = fixture.componentInstance;
      expect(el.querySelector('mat-dialog-content')!.classList).toContain('rh-scroll-hint');
      // d14-t-live-dialog-linkfeld-abgeschnitten: mit echtem Text passt die Beschriftung neben „Laden“
      await useRealTranslations('de');
      await fixture.whenStable();
      const label = el.querySelector('.ab-link mat-label')!.parentElement!;
      expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
      c.link.set('https://lichess.org/broadcast/fide-world-chess-championship-2026/game-3/fnmEB1kH/RD8sbYw1');
      c.lookup();
      http.expectOne(r => r.url === '/api/live-boards/external').flush({ ...WM, games: [{ ...WM.games[0], result: '1/2-1/2' }] });
      await fixture.whenStable();
      const boxes = [...el.querySelectorAll('.ab-check')].map(b => b.getBoundingClientRect().width);
      expect(boxes.length).toBe(2);
      for (const w of boxes) expect(w).toBeGreaterThanOrEqual(24);
      const field = el.querySelector('.ab-link .ab-field')!.getBoundingClientRect();
      const load = el.querySelector('.ab-load')!.getBoundingClientRect();
      expect(load.left).toBeGreaterThanOrEqual(field.right);
      expect(load.top).toBeLessThan(field.bottom);
      expect(el.querySelector('.ab-result .ab-meta')!.textContent).toBe('½–½');
      expect(getComputedStyle(el.querySelector('.ab-result .ab-list')!).maxHeight).toBe('none');
      expect(parseFloat(getComputedStyle(el.querySelector('.ab-scroll')!).maxHeight)).toBeLessThanOrEqual(240);
    } finally { el.remove(); }
  });

  it('Grenze: höchstens 4 fremde Runden', async () => {
    await setup({ rows: [], added: [], ext: ['Round001.Game0001', 'Round002.Game0001', 'Round003.Game0001', 'Round004.Game0001'] });
    const c = fixture.componentInstance;
    expect(c.canAddExt('Round005')).toBeFalse();
    expect(c.canAddExt('Round001')).toBeTrue();
  });

  // d15-t-live-dialog-spielername-gekuerzt
  it('schmal: lange Spielernamen brechen um statt mit „…“ zu enden', async () => {
    await setup({ rows: [{ ...rows[0], white: 'Mustermann-Beispielsberger, Maximilian', black: 'Gastspieler-Langenname, Alexander' }], added: [], ext: [] });
    const host = fixture.nativeElement as HTMLElement;
    host.style.cssText = 'display: block; width: 300px';
    const names = host.querySelector<HTMLElement>('.ab-players')!;
    expect(getComputedStyle(names).textOverflow).not.toBe('ellipsis');
    expect(names.scrollWidth).toBeLessThanOrEqual(names.clientWidth);
    expect(names.clientHeight).toBeGreaterThan(30);
  });
});
