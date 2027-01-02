import { OverlayContainer } from '@angular/cdk/overlay';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { ChessBoardComponent } from '@rh/shared/pgn-viewer/chess-board.component';
import { ReplayMark } from '@rh/shared/player-card/game-replay.component';
import { KNOWN_MARK_TAGS } from '@rh/shared/mark-position/mark-tags';
import { setEinkActive } from '@rh/core/eink';
import { expectEdgeInFront, expectEinkDialog } from '@rh/testing/eink-dialog';
import { inFrame } from '@rh/testing/phone-frame';
import { LineupsApiService } from '../core/lineups';
import { MarkedPositionsDialogComponent, openMarkedPositions } from './marked-positions-dialog.component';
import { of } from 'rxjs';

/** „+" in LeagueHub (0.862.0, Wunsch 2026-10-27): Diagramm, wer am Zug, Klassifizierung + Bemerkung, ‹ › durch die Stellungen. */
describe('MarkedPositionsDialogComponent', () => {
  const MAIN: ReplayMark = { fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', positionKey: 'k1', ply: 3,
    variationFromPly: null, variationUci: null, count: 2, tags: ['tactic', 'Motiv'], comments: ['von b'], myTags: ['tactic'],
    myComment: 'meins', mine: true };
  const VAR: ReplayMark = { fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 1 2', positionKey: 'k2', ply: null,
    variationFromPly: 1, variationUci: 'c7c5 g1f3', count: 1, tags: ['opening'], comments: [], myTags: [], myComment: null, mine: false };

  async function setup(api: Partial<LineupsApiService>, games = [{ clubGameId: 9, subtitle: 'A – B' }]) {
    const ref = { close: jasmine.createSpy('close'), updateSize: jasmine.createSpy('updateSize') };
    TestBed.configureTestingModule({
      imports: [MarkedPositionsDialogComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: LineupsApiService, useValue: api },
        { provide: MAT_DIALOG_DATA, useValue: { games } }, { provide: MatDialogRef, useValue: ref }],
    });
    const fixture = TestBed.createComponent(MarkedPositionsDialogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, ref, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('Partie-Stellung: Überschrift, wer am Zug, eigene Notizen, fremde Bemerkung; › zur Variante', async () => {
    const { fixture, c, el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN, VAR]) });
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    expect(text()).toContain('Interessante Stellung aus Partie');
    expect(text()).toContain('Schwarz am Zug');
    expect(text()).toContain('nach Zug 2');
    expect(text()).toContain('1 / 2');
    expect(text()).toContain('von b');
    expect(c.tags()).toEqual(['tactic']);
    expect(c.comment()).toBe('meins');
    expect(el.querySelector('app-chess-board')).not.toBeNull();

    (el.querySelectorAll<HTMLButtonElement>('.mp-nav')[1]).click();
    fixture.detectChanges();
    expect(text()).toContain('Interessante Stellung aus Variante');
    expect(text()).toContain('Weiß am Zug');
    expect(text()).toContain('Variante ab Zug 1');
    expect(c.tags()).toEqual([]);
    expect((el.querySelectorAll<HTMLButtonElement>('.mp-nav')[1]).disabled).toBeTrue();
  });

  it('Blättern stellt ein gedrehtes Brett zurück', async () => {
    const { fixture, c } = await setup({ clubGameMarks: () => Promise.resolve([MAIN, VAR]) });
    const board = () => fixture.debugElement.query(By.directive(ChessBoardComponent)).componentInstance as ChessBoardComponent;
    const first = board();
    first.turned.set(true);
    fixture.detectChanges();
    expect(first.turned()).toBeTrue();
    c.go(1);
    fixture.detectChanges();
    expect(board()).toBe(first);
    expect(first.turned()).toBeFalse();
  });

  // 0.865.0, Wunsch 2026-10-28: „zeig beim Klicken auf + normal die hinterlegte Klassifizierung + Kommentar, irgendwo klein ein
  // Bleistift zum Bearbeiten, dann stehen alle zum Auswählen + Edit für Kommentar"
  it('erst lesen (Schlagworte + Bemerkungen, kein Speichern), Bleistift → alle Schlagworte, Textfeld und Speichern', async () => {
    const { fixture, el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN, VAR]) });
    const chips = () => [...el.querySelectorAll('.mn-chip')].map(x => x.textContent!.trim());
    expect(chips()).toEqual(['markPosition.tag.tactic', 'Motiv']);
    expect(el.querySelector('.mn-mine')?.textContent).toBe('meins');
    expect(el.querySelector('textarea')).toBeNull();
    expect(el.querySelector('.mp-save')).toBeNull();
    (el.querySelector('.mn-pencil') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(chips().length).toBeGreaterThan(14);
    expect(el.querySelector('textarea')).not.toBeNull();
    expect(el.querySelector('.mp-save')).not.toBeNull();
    (el.querySelectorAll<HTMLButtonElement>('.mp-nav')[1]).click();      // nächste Stellung wieder zum Lesen
    fixture.detectChanges();
    expect(el.querySelector('textarea')).toBeNull();
    expect(chips()).toEqual(['markPosition.tag.opening']);
  });

  // d9-l-plus-fenster-speichern-abstand: gesperrtes Speichern nennt den Grund, ist Hauptknopf, „Schließen“ mit 8 px Abstand
  it('Bearbeiten: „Speichern“ gesperrt mit Grund, Hauptknopf, Abstand zu „Schließen“; Grund weg, sobald etwas geändert ist', async () => {
    const { fixture, c, el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN]) });
    (el.querySelector('.mn-pencil') as HTMLButtonElement).click();
    fixture.detectChanges();
    const save = el.querySelector('.mp-save') as HTMLButtonElement;
    expect(save.disabled).toBeTrue();
    expect(save.classList).toContain('btn-pri');
    expect(el.querySelector('#mp-why')?.textContent).toContain('erst eine Klassifizierung oder Bemerkung ändern');
    // d13: der Grund steht in der Knopfleiste (scrollt nicht mit), der Inhalt trägt den Weiterscroll-Schatten
    expect(el.querySelector('.mp-actions > .mp-why')).not.toBeNull();
    expect(el.querySelector('mat-dialog-content .mp-why')).toBeNull();
    expect(el.querySelector('mat-dialog-content')!.classList).toContain('rh-scroll-hint');
    expect(save.getAttribute('aria-describedby')).toBe('mp-why');
    expect(getComputedStyle(el.querySelector('.mp-actions')!).columnGap).toBe('8px');
    expect(getComputedStyle(save).cursor).not.toBe('progress');
    c.comment.set('anders');
    fixture.detectChanges();
    expect((el.querySelector('.mp-save') as HTMLButtonElement).disabled).toBeFalse();
    expect(el.querySelector('#mp-why')).toBeNull();
    expect(el.querySelector('.mp-save')!.getAttribute('aria-describedby')).toBeNull();
  });

  for (const edit of [false, true]) it(`E-Ink, 480 × 640: Titel und Knöpfe sichtbar, Linie durchgehend, Kante vor dem Inhalt (Bearbeiten ${edit}, d16)`, async () => {
    // ohne Animation: sonst wird der Dialog mitunter noch auf 80 % verkleinert gemessen
    TestBed.configureTestingModule({ providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: LineupsApiService, useValue: { clubGameMarks: () => Promise.resolve([{ ...MAIN, comments: Array(12).fill('von b') }]) } }] });
    const ref = TestBed.inject(MatDialog).open(MarkedPositionsDialogComponent, { width: '480px', maxWidth: '94vw', data: { games: [{ clubGameId: 9, subtitle: 'A – B' }] } });
    const draw = async () => { TestBed.inject(ApplicationRef).tick(); await new Promise(r => setTimeout(r)); ref.componentRef!.changeDetectorRef.detectChanges(); };
    await draw();
    await draw();
    if (edit) { document.querySelector<HTMLButtonElement>('.mn-pencil')!.click(); await draw(); }
    setEinkActive(true);
    try {
      inFrame(TestBed.inject(OverlayContainer).getContainerElement(), 480, root => {
        expect(!!root.querySelector('.mp-edit')).toBe(edit);
        root.querySelector('.mp-board')!.replaceChildren();   // chessground hat feste Pixelmaße des großen Fensters
        expectEinkDialog(root, 640);
        expectEdgeInFront(root.querySelector('.mat-mdc-dialog-content')!);
      }, 640);
    } finally { setEinkActive(false); ref.close(); await new Promise(r => setTimeout(r)); }
  });

  it('Speichern schickt die eigenen Notizen und bleibt auf der Stellung; „In der Partie zeigen" schließt mit ihr', async () => {
    const saved = { ...VAR, myTags: ['trap'], myComment: 'neu', mine: true, count: 2 };
    const put = jasmine.createSpy('put').and.returnValue(Promise.resolve([MAIN, saved]));
    const { fixture, c, ref, el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN, VAR]), setClubGameMarkNotes: put });
    c.go(1);
    c.tags.set(['trap']);
    c.comment.set(' neu ');
    fixture.detectChanges();
    await c.save();
    expect(put).toHaveBeenCalledWith(9, VAR.fen, ['trap'], 'neu');
    expect(c.index()).toBe(1);
    expect(c.dirty()).toBeFalse();
    fixture.detectChanges();
    expect(el.textContent).toContain('Gespeichert.');

    c.show(c.current()!);
    expect(ref.close).toHaveBeenCalledWith({ clubGameId: 9, mark: saved });
  });

  // Nachtrag (Wunsch 2026-10-27: „je Runde und je Liga +30, Klick bringt diese 30 Stellungen, jeweils mit ‚in der Partie zeigen'").
  it('mehrere Partien: Stellungen hintereinander, Untertitel je Partie, Speichern frischt nur die eigene Partie auf', async () => {
    const byGame: Record<number, ReplayMark[]> = { 9: [MAIN], 11: [VAR] };
    const put = jasmine.createSpy('put').and.callFake((id: number) => Promise.resolve([{ ...byGame[id][0], myTags: ['trap'] }]));
    const { fixture, c, ref, el } = await setup({ clubGameMarks: (id: number) => Promise.resolve(byGame[id]), setClubGameMarkNotes: put },
      [{ clubGameId: 9, subtitle: 'Runde 1 · Brett 1' }, { clubGameId: 11, subtitle: 'Runde 2 · Brett 3' }]);
    expect(el.textContent).toContain('Runde 1 · Brett 1');
    expect(el.textContent).toContain('1 / 2');
    c.go(1);
    fixture.detectChanges();
    expect(el.textContent).toContain('Runde 2 · Brett 3');
    c.tags.set(['trap']);
    await c.save();
    expect(put).toHaveBeenCalledWith(11, VAR.fen, ['trap'], null);
    expect(c.items().map(i => i.mark.myTags)).toEqual([['tactic'], ['trap']]);
    c.show(c.current()!);
    expect(ref.close).toHaveBeenCalledWith(jasmine.objectContaining({ clubGameId: 11 }));
  });

  // d8-l-plus-dialog-fremde-flaeche: bei nur einer Stellung keine blassen, nutzlosen ‹ ›; der Titel bleibt mittig
  it('eine Stellung: keine Blätterpfeile, zwei Platzhalter', async () => {
    const { el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN]) });
    expect(el.querySelectorAll('.mp-nav').length).toBe(0);
    expect(el.querySelectorAll('.mp-nav-slot').length).toBe(2);
    expect(el.querySelector('.mp-board')).not.toBeNull();
  });

  it('Zugangabe ohne Auslassungspunkte: nach Weiß- und Schwarzzug „nach Zug 6“', async () => {
    const { c, el } = await setup({ clubGameMarks: () => Promise.resolve([{ ...MAIN, ply: 11 }, { ...MAIN, positionKey: 'k3', ply: 12 }]) });
    expect(c.where()).toBe('nach Zug 6');
    c.go(1);
    expect(c.where()).toBe('nach Zug 6');
    expect(getComputedStyle(el.querySelector('.mp-where')!, '::before').content).toContain('·');
  });

  it('Brett nach Fensterhöhe: bei 768 px höchstens 290 px, bei 1080 px 360 px', async () => {
    const { el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN]) });
    const styles = Array.from(document.querySelectorAll('style')).map(n => `<style>${n.textContent}</style>`).join('');
    const width = (height: number) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `width:440px;height:${height}px`;
      document.body.appendChild(frame);
      const doc = frame.contentDocument!;
      doc.open();
      doc.write(`<!doctype html><html><head>${styles}</head><body>${el.outerHTML}</body></html>`);
      doc.close();
      const w = doc.querySelector('.mp-board')!.getBoundingClientRect().width;
      frame.remove();
      return w;
    };
    expect(width(768)).toBeLessThanOrEqual(290);
    expect(width(768)).toBeGreaterThanOrEqual(240);
    expect(width(1080)).toBe(360);
  });

  // d16-l-plus-fenster-bemerkung-unter-der-kante (der Test davor misst nur die Brettbreite beim Lesen): das echte Fenster mit
  // Titel und Knopfleiste, deutsche Schlagworte, beim Bearbeiten — in iframes der geprüften Fenstergrößen.
  // Beide Fälle: mit Bemerkungen anderer (auch langen) rutschte das eigene Feld bei 1366 × 768 wieder unter die Kante.
  for (const comments of [[], ['ui-sweep'], ['ui-sweep', 'Hier war Sd5 stark. '.repeat(20)]])
  it(`Bearbeiten: Bemerkungsfeld ab Tablet ohne Scrollen im Fenster, Titelzeile ohne Leerraum (${comments.length} Bemerkungen anderer)`, async () => {
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'de' }),
      { provide: LineupsApiService, useValue: { clubGameMarks: () => Promise.resolve([{ ...MAIN, tags: [], comments, myTags: [] }]) } }] });
    const tag: Record<(typeof KNOWN_MARK_TAGS)[number], string> = { tactic: 'Taktik', combination: 'Kombination', sacrifice: 'Opfer', attack: 'Angriff',
      defence: 'Verteidigung', strategy: 'Strategie', positional: 'Positionell', calculation: 'Rechnen', endgame: 'Endspiel', opening: 'Eröffnung',
      trap: 'Falle', critical: 'Kritischer Moment', instructive: 'Lehrreich', beautiful: 'Schön' };
    TestBed.inject(TranslateService).setTranslation('de', { common: { add: 'Hinzufügen' }, markPosition: { tag, tags: 'Klassifizierung',
      comment: 'Bemerkung', ownTag: 'Eigenes Schlagwort', othersComments: 'Bemerkungen anderer', history: 'Frühere Fassungen' } });
    const dialog = TestBed.inject(MatDialog);
    void openMarkedPositions(dialog, [{ clubGameId: 9, subtitle: 'Brett 3: Ackermann, Anna – Brunner, Bert' }]);
    const settle = async () => { await new Promise(r => setTimeout(r)); TestBed.inject(ApplicationRef).tick(); };
    const measure = async (html: string, width: number, height: number, finger = false) => {
      const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map(n =>
        n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">` : `<style>${n.textContent}</style>`).join('');
      const frame = document.createElement('iframe');
      frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
      document.body.appendChild(frame);
      try {
        const loaded = new Promise(r => frame.addEventListener('load', r, { once: true }));
        const doc = frame.contentDocument!;
        doc.open();
        doc.write(`<!doctype html><html><head>${styles}<style>.mat-mdc-dialog-surface { transform: none !important; transition: none !important; }</style></head><body>${html}</body></html>`);   // ohne Öffnen-Animation (scale 0,8)
        doc.close();
        await loaded;
        // Headless-Chrome meldet immer eine Maus: am Touchgerät gelten die Regeln unter (pointer: coarse) (höhere Chips und Felder)
        if (finger) for (const rule of Array.from(doc.styleSheets).flatMap(s => Array.from(s.cssRules)) as CSSMediaRule[]) {
          if (rule.media?.mediaText.includes('(pointer: coarse)')) rule.media.mediaText = rule.media.mediaText.replaceAll('(pointer: coarse)', '(min-width: 0px)');
        }
        const box = (sel: string) => doc.querySelector(sel)!.getBoundingClientRect();
        // im Kopiefenster läuft kein ResizeObserver: das Brett wie ChessBoardComponent auf die Breite seines Platzes setzen
        for (const x of Array.from(doc.querySelectorAll<HTMLElement>('.cg-square, .cg-square cg-container')))
          x.style.width = x.style.height = `${box('.mp-board').width}px`;
        return { note: box('#mn-comment').bottom, content: box('mat-dialog-content').bottom, chip: box('.mn-chip').height, chipLeft: box('.mn-chip').left, chipTop: box('.mn-chip').top,
          boardRight: box('.mp-board').right, boardBottom: box('.mp-board').bottom, title: box('.mp-title').height,
          board: box('.mp-board').width, top: box('.mat-mdc-dialog-surface').top, bottom: box('.mat-mdc-dialog-surface').bottom };
      } finally { frame.remove(); }
    };
    try {
      await settle();
      await settle();
      (document.querySelector('.lh-dialog .mn-pencil') as HTMLButtonElement).click();
      await settle();
      const html = document.querySelector('.cdk-overlay-container')!.outerHTML;
      const own = document.querySelector('.lh-dialog #mn-comment')!;
      const quotes = Array.from(document.querySelectorAll('.lh-dialog blockquote'));
      expect(quotes.map(q => q.textContent)).toEqual(comments);
      for (const q of quotes) expect(own.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING).withContext('hinter dem eigenen Feld').toBeTruthy();
      for (const [w, h] of [[1366, 768], [1280, 900], [820, 1180], [1920, 1080]]) {
        const m = await measure(html, w, h);
        const at = `${w} × ${h}: ${JSON.stringify(m)}`;
        expect(m.note).withContext(at).toBeLessThanOrEqual(m.content);
        expect(m.top).withContext(at).toBeGreaterThanOrEqual(0);
        expect(m.bottom).withContext(at).toBeLessThanOrEqual(h);
        expect(m.title).withContext(at).toBeLessThanOrEqual(52);
        expect(m.board).withContext(at).toBe(h >= 1000 ? 360 : h === 900 ? 280 : 200);
      }
      expect((await measure(html, 390, 844)).board).toBeLessThan(240);
      // Touch-Tablet quer und hoch
      for (const [w, h] of [[1024, 768], [820, 1180]]) {
        const m = await measure(html, w, h, true);
        const at = `Finger ${w} × ${h}: ${JSON.stringify(m)}`;
        expect(m.chip).withContext(at).toBeGreaterThanOrEqual(36);
        expect(m.note).withContext(at).toBeLessThanOrEqual(m.content);
        expect(m.bottom).withContext(at).toBeLessThanOrEqual(h);
        expect(m.board).withContext(at).toBeGreaterThanOrEqual(200);
      }
      // Handy quer: Klassifizierung neben statt unter dem Brett, Knopfleiste im Fenster
      for (const [w, h] of [[844, 390], [740, 360]]) {
        const m = await measure(html, w, h, true);
        const at = `Handy quer ${w} × ${h}: ${JSON.stringify(m)}`;
        expect(m.top).withContext(at).toBeGreaterThanOrEqual(0);
        expect(m.bottom).withContext(at).toBeLessThanOrEqual(h);
        expect(m.chipLeft).withContext(at).toBeGreaterThanOrEqual(m.boardRight);
        expect(m.chipTop).withContext(at).toBeLessThan(m.content - 100);
        expect(m.boardBottom).withContext(at).toBeLessThanOrEqual(m.content);
        expect(m.board).withContext(at).toBeGreaterThanOrEqual(160);
      }
    } finally {
      dialog.closeAll();
      await settle();
      await settle();
    }
  });

  it('Ladefehler → Meldung statt leerer Liste', async () => {
    const { el } = await setup({ clubGameMarks: () => Promise.reject(new Error('x')) });
    expect(el.querySelector('[role=alert]')?.textContent).toContain('nicht geladen');
  });

  // 0.866.0: „In der Partie zeigen" stand einen Halbzug zu weit (markiert nach 6…O-O, Nachspielen auf 7.Dc2)
  it('„In der Partie zeigen": Halbzug der Marke → Zug-Index des Nachspielens (ply − 1), Variante → erste Marke', async () => {
    const open = (mark: ReplayMark) => ({ open: () => ({ afterClosed: () => of({ clubGameId: 9, mark }) }) }) as any;
    expect(await openMarkedPositions(open(MAIN), [])).toEqual({ clubGameId: 9, start: { kind: 'ply', ply: 2 } });
    expect(await openMarkedPositions(open({ ...MAIN, ply: 0 }), [])).toEqual({ clubGameId: 9, start: { kind: 'ply', ply: -1 } });
    expect(await openMarkedPositions(open(VAR), [])).toEqual({ clubGameId: 9, start: { kind: 'mark' } });
  });

  it('öffnet mit panelClass lh-dialog (LeagueHub-Fläche statt Material-Grau, d8)', async () => {
    const dialog = { open: jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) }) };
    await openMarkedPositions(dialog as never, []);
    expect(dialog.open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ panelClass: 'lh-dialog' }));
  });

  // d14-l-plus-fenster-farbe-am-zug-vertauscht: im dunklen Modus war „Schwarz am Zug“ ein heller Punkt
  it('Farbe am Zug: „Schwarz“ auch im dunklen Modus dunkler als „Weiß“', async () => {
    const { fixture, el } = await setup({ clubGameMarks: () => Promise.resolve([MAIN, VAR]) });
    document.documentElement.classList.add('dark-theme');
    try {
      const sum = () => getComputedStyle(el.querySelector('.mp-dot')!).backgroundColor.match(/\d+/g)!.slice(0, 3).reduce((a, b) => a + +b, 0);
      const black = sum();
      (el.querySelectorAll<HTMLButtonElement>('.mp-nav')[1]).click();
      fixture.detectChanges();
      expect(black).toBeLessThan(200);
      expect(sum()).toBeGreaterThan(600);
    } finally { document.documentElement.classList.remove('dark-theme'); }
  });
});
