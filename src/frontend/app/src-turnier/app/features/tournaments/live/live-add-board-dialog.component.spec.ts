import { OverlayContainer } from '@angular/cdk/overlay';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { setEinkActive } from '@rh/core/eink';
import { expectEdgeInFront, expectEinkDialog } from '@rh/testing/eink-dialog';
import { inFrame } from '@rh/testing/phone-frame';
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

  it('leeres Link-Feld nennt den Grund für „Laden“, mit der Eingabe verschwindet er', async () => {
    await setup({ rows: [], added: [], ext: [] });
    const el = fixture.nativeElement as HTMLElement;
    const load = el.querySelector<HTMLButtonElement>('.ab-load')!;
    expect(load.disabled).toBeTrue();
    expect(el.querySelector('.why[role="status"]')?.textContent).toBe('tournaments.live.linkFirst');
    fixture.componentInstance.link.set('https://lichess.org/broadcast/x');
    await fixture.whenStable();
    expect(load.disabled).toBeFalse();
    expect(el.querySelector('.why')).toBeNull();
  });

  it('Trennpunkte aus rh-dots statt im Text, Liste der Runde mit gemeinsamem Weiterscroll-Hinweis', async () => {
    await setup({ rows, added: [], ext: [] });
    fixture.componentInstance.round.set(WM);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    for (const line of [el.querySelector('.ab-round')!, el.querySelector('.ab-scroll .ab-meta')!]) {
      expect(line.classList).toContain('rh-dots');
      expect(line.children.length).toBe(2);
      expect(line.textContent).not.toContain('·');
    }
    expect(el.querySelector('.ab-scroll')!.classList).toContain('rh-scroll-hint-y');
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
    expect(Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.ab-round > span')).map(s => s.textContent)).toEqual(['FIDE World Championship 2026', 'Game 3']);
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
    expect(Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.ab-round > span')).map(s => s.textContent)).toEqual(['LCC Swiss', 'Round 2']);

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

  it('E-Ink, 480 × 640: Kante der Brettliste vor der angeschnittenen Zeile, Linie über den Knöpfen durchgehend (d16)', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })] });
    await useRealTranslations('de');
    const many = Array.from({ length: 12 }, (_, i) => ({ ...rows[0], key: '4.' + i, board: i + 1 }));
    const ref = TestBed.inject(MatDialog).open(LiveAddBoardDialogComponent, { width: '560px', maxWidth: '94vw', data: { rows: many, added: [], ext: [] } });
    ref.componentRef!.changeDetectorRef.detectChanges();
    await new Promise(r => setTimeout(r));   // Material setzt die Klasse „mit Knöpfen“ erst danach
    setEinkActive(true);
    try {
      inFrame(TestBed.inject(OverlayContainer).getContainerElement(), 480, root => {
        expectEinkDialog(root, 640);
        expectEdgeInFront(root.querySelector('.ab-scroll')!);
      }, 640);
    } finally { setEinkActive(false); ref.close(); await new Promise(r => setTimeout(r)); }
  });

  // Nachprüfung d16: der neue Grund unter „Laden“ machte den Inhalt am Laptop ein paar Pixel zu hoch, er rollte und schnitt die Zeile an.
  it('Laptop 1366 × 768, 30 Bretter, leeres Link-Feld: nur die Brettliste rollt, der Grund unter „Laden“ steht ganz im Bild', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })] });
    await useRealTranslations('de');
    const many = Array.from({ length: 30 }, (_, i) => ({ ...rows[0], key: '4.' + i, board: i + 1 }));
    const ref = TestBed.inject(MatDialog).open(LiveAddBoardDialogComponent, { width: '560px', maxWidth: '94vw', data: { rows: many, added: [], ext: [] } });
    ref.componentRef!.changeDetectorRef.detectChanges();
    await new Promise(r => setTimeout(r));
    try {
      for (const height of [704, 768, 800, 900]) {
        inFrame(TestBed.inject(OverlayContainer).getContainerElement(), 1366, root => {
          const content = root.querySelector<HTMLElement>('.mat-mdc-dialog-content')!, list = root.querySelector<HTMLElement>('.ab-scroll')!;
          const why = root.querySelector<HTMLElement>('.why')!.getBoundingClientRect(), c = content.getBoundingClientRect();
          expect(content.scrollHeight).withContext(`Inhalt rollt nicht bei ${height} px`).toBeLessThanOrEqual(content.clientHeight);
          expect(why.height).withContext('Grund sichtbar').toBeGreaterThan(10);
          expect(why.bottom).withContext(`Grund ganz im Inhalt bei ${height} px`).toBeLessThanOrEqual(c.bottom + 0.5);
          expect(list.scrollHeight).withContext('die Brettliste rollt').toBeGreaterThan(list.clientHeight + 40);
          expect(list.clientHeight).withContext(`mindestens drei Zeilen bei ${height} px`).toBeGreaterThanOrEqual(132);
        }, height);
      }
    } finally { ref.close(); await new Promise(r => setTimeout(r)); }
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
