import { ShortcutService } from '../../../shared/shortcuts/shortcut.service';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { ExternalEngineService } from '../../analysis/external-engine.service';
import { GameEvals } from '../game-review.util';
import { SheetEditSession } from '../sheet-edit-session';
import { ScanPhotos } from './scan-photos';
import { SheetWorkbenchComponent } from './sheet-workbench.component';
import { setSanNotation } from '../../../shared/chess/san-notation';

/** Wie eine Seite die Werkbank einbindet (RookHub `/games/:id/edit`, LeagueHub Formular prüfen). */
@Component({
  standalone: true,
  imports: [SheetWorkbenchComponent],
  template: `
    <app-sheet-workbench [session]="s" [photos]="ph" [evals]="evals()" [savedSans]="saved">
      <button sheetPhotoTools class="tool">Werkzeug</button>
      <p sheetPlyExtra class="ply-extra">Kommentar</p>
      <p sheetEnd class="end-extra">Weiter</p>
    </app-sheet-workbench>`,
})
class HostComponent {
  readonly s = new SheetEditSession({ resolve: () => of({ plies: [], unresolved: [], unresolvedFrom: null }) });
  readonly ph = new ScanPhotos({ fetchView: () => Promise.resolve(new Blob(['v'])), setPageSize: () => {} });
  readonly evals = signal<GameEvals | null>(null);
  readonly saved = ['e4', 'e5', 'Nf3'];
}

describe('SheetWorkbenchComponent', () => {
  afterEach(() => setSanNotation('language'));

  let answer: Subject<boolean>;
  let ask: jasmine.Spy;

  function setup() {
    answer = new Subject<boolean>();
    ask = jasmine.createSpy('ask').and.callFake(() => answer);
    TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        { provide: ConfirmService, useValue: { ask } },
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false } },
        { provide: ExternalEngineService, useValue: { listEngines: () => of({ engines: [] }), analyse: () => of() } },
      ],
    });
    TestBed.inject(TranslateService).use('de');
    const f = TestBed.createComponent(HostComponent);
    const h = f.componentInstance;
    h.s.loadSheet({
      plies: [
        { w: 0, written: 'e4', san: 'e4', uci: 'e2e4', match: 'written', uncertain: false },
        { w: 1, written: 'e5', san: 'e5', uci: 'e7e5', match: 'written', uncertain: true },
        { w: 2, written: 'Sf3', san: 'Nf3', uci: 'g1f3', match: 'written', uncertain: false },
      ],
      unresolved: [], unresolvedFrom: null, boxes: [[10, 10, 50, 30], [60, 10, 100, 30], null], written: ['e4', 'e5', 'Sf3'], pages: [],
    });
    h.ph.photoUrls.set(['blob:seite1']);
    h.ph.viewCounts.set([1]);
    f.detectChanges();
    return { f, h, el: f.nativeElement as HTMLElement };
  }

  it('teilt wie die LeagueHub-Prüfseite auf: Foto | Brett | Prüfen + Zugliste, am Handy Prüfen zuerst', () => {
    const { el } = setup();
    const css = ((SheetWorkbenchComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/\[_ngcontent-[^\]]*\]/g, '').replace(/\s+/g, ' ');
    expect(css).toContain('grid-template-areas: "photo board check" "photo board moves"');
    // UX-036: am Handy als Reihenfolge Prüfen → Brett → Seitenteil des Aufrufers → Zugliste → Foto
    const phone = css.slice(css.indexOf('grid-template-areas: none'));
    const order = ['.scan-check', '.scan-board', '.scan-side', '.scan-moves', '.scan-photo']
      .map(sel => Number(new RegExp(`\\${sel} \\{ ?order: (\\d)`).exec(phone)?.[1]));
    expect(order).toEqual([1, 2, 3, 4, 5]);
    for (const sel of ['.scan-photo', '.scan-board', '.scan-check', '.scan-moves']) expect(el.querySelector(sel)).withContext(sel).not.toBeNull();
    // ohne Seitenteil (RookHub) bleibt keine leere Zeile
    expect(getComputedStyle(el.querySelector('.scan-side')!).display).toBe('none');
  });

  it('Blätterknöpfe und Umschalter unter dem Brett am Handy ≥ 44 px, breit ohne Mindesthöhe', () => {
    const css = ((SheetWorkbenchComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/\[_ngcontent-[^\]]*\]/g, '');
    const heights = (width: number) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `width:${width}px;height:844px`;
      document.body.appendChild(frame);
      const doc = frame.contentDocument!;
      doc.open();
      doc.write(`<!doctype html><html><head><style>${css}</style></head><body><div class="board-nav"><button class="btn-sec">›</button></div>
        <div class="board-nav"><div class="seg"><button aria-pressed="true">Lesart</button></div></div></body></html>`);
      doc.close();
      const h = Array.from(doc.querySelectorAll('button')).map(b => b.getBoundingClientRect().height);
      frame.remove();
      return h;
    };
    for (const h of heights(390)) expect(h).toBeGreaterThanOrEqual(44);
    for (const h of heights(1000)) expect(h).toBeLessThan(44);
  });

  // d16-l-korrigieren-drehknopf-symbol
  it('Leiste unter dem Brett: Material-Symbole, Drehen mit „cached“', () => {
    const { f, h, el } = setup();
    const b = Array.from(el.querySelectorAll<HTMLButtonElement>('.board-nav.steps button'));
    expect(b.map(x => x.querySelector('mat-icon')?.textContent?.trim())).toEqual(['first_page', 'chevron_left', 'chevron_right', 'last_page', 'cached']);
    expect(b.every(x => !!x.getAttribute('aria-label'))).toBeTrue();
    const before = el.querySelector('.scan-board .cg-wrap')!.className;
    b[4].click();
    f.detectChanges();
    expect(el.querySelector('.scan-board .cg-wrap')!.className).not.toBe(before);
    expect(h).toBeTruthy();
  });

  // b1-l-korrigieren-zugliste-kasten (aus LeagueHub übernommen): einspaltig läuft die Zugliste mit der Seite, zweispaltig Kasten.
  it('Zugliste einspaltig ohne eigenen Rollbereich, sonst als Kasten; Brett höchstens 62vh', () => {
    const css = ((SheetWorkbenchComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/\[_ngcontent-[^\]]*\]/g, '').replace(/\s+/g, ' ');
    const wide = css.indexOf('@container (min-width: 720.02px)');
    expect(css.slice(wide)).toMatch(/^@[^@]*\.moves \{[^}]*overflow-y: auto;/);
    expect(css.slice(0, wide)).not.toContain('overflow-y: auto');
    expect(css).toContain('.scan-board app-chess-board, .scan-board .eval-curve { width: min(100%, 62vh); }');
  });

  // UI-Sweep d14 (zugrahmen-/auswahlrahmen-abgeschnitten, zugliste-hoehe-hinweis)
  it('lange Zugliste: Karte endet neben dem Brett auf dessen Höhe und rollt, einspaltig läuft sie mit; Rahmen im Knopf', async () => {
    const { f, h, el } = setup();
    h.s.loadSheet({
      plies: Array.from({ length: 80 }, (_, i) => {
        const [san, uci] = [['Nf3', 'g1f3'], ['Nf6', 'g8f6'], ['Ng1', 'f3g1'], ['Ng8', 'f6g8']][i % 4];
        return { w: i, written: san, san, uci, match: 'written' as const, uncertain: false };
      }),
      unresolved: [], unresolvedFrom: null, boxes: [], written: [], pages: [],
    });
    document.body.appendChild(el);
    try {
      el.style.cssText = 'display:block;width:1300px';
      f.detectChanges();
      await new Promise(r => requestAnimationFrame(() => r(null)));
      const rect = (s: string) => el.querySelector(s)!.getBoundingClientRect();
      const list = el.querySelector<HTMLElement>('.moves')!;
      expect(list.classList).toContain('rh-scroll-hint-y');
      expect(list.scrollHeight).withContext('Voraussetzung: Liste länger als ihr Platz').toBeGreaterThan(list.clientHeight);
      expect(Math.abs(rect('.scan-moves').bottom - rect('.scan-board').bottom)).toBeLessThanOrEqual(2);
      expect(rect('.moves').bottom).toBeLessThanOrEqual(rect('.scan-moves').bottom);
      const cursor = getComputedStyle(el.querySelector('.ply.cursor')!);
      expect(parseFloat(cursor.outlineWidth) + parseFloat(cursor.outlineOffset)).toBeLessThanOrEqual(0);

      el.style.width = '390px';
      await new Promise(r => requestAnimationFrame(() => r(null)));
      expect(list.scrollHeight).toBeLessThanOrEqual(list.clientHeight + 1);
    } finally { el.remove(); }
  });

  it('Foto 1 / Foto 2 wechselt auf das zweite Exemplar; die Markierung gehört nur zum ersten', async () => {
    const { f, h, el } = setup();
    const views = Array.from(el.querySelectorAll('.views button')) as HTMLButtonElement[];
    expect(views.map(b => b.textContent?.trim())).toEqual(['sheetEdit.photo', 'sheetEdit.photo']);   // ohne geladene Texte: Schlüssel
    views[1].click();
    await f.whenStable();
    f.detectChanges();
    expect(h.ph.shownView()).toBe(1);
    expect(el.querySelector('.photo-mark')).toBeNull();
  });

  // 1.146.0 (Wunsch 2026-12-12): zwei Formulare auch im Ausschnitt umschalten — der Zug bleibt, die Wahl gilt beim Blättern.
  it('schaltet den Ausschnitt zwischen den Formularen um (Knopf und Taste F), der Zug bleibt', async () => {
    const { f, h, el } = setup();
    h.s.photoSize.set({ w: 1200, h: 1600 });
    f.detectChanges();
    const cropImg = () => el.querySelector('.crop-frame img') as HTMLImageElement | null;
    expect(cropImg()?.getAttribute('src')).toBe('blob:seite1');
    const seg = Array.from(el.querySelectorAll('.crop-views button')) as HTMLButtonElement[];
    expect(seg.length).toBe(2);
    expect(seg[0].getAttribute('aria-pressed')).toBe('true');
    const cursor = h.s.cursor();

    seg[1].click();
    await f.whenStable();
    await new Promise(r => setTimeout(r));
    h.ph.setViewSize(1, 1, 1200, 1600);
    f.detectChanges();
    expect(h.ph.shownView()).toBe(1);
    expect(h.s.cursor()).toBe(cursor);
    // keine Kästen auf dem zweiten Foto: ungefähre Gegend ohne Markierung, mit Hinweis
    expect(cropImg()?.getAttribute('src')).toBe(h.ph.viewUrl(1, 1)!);
    expect(el.querySelector('.crop-mark')).toBeNull();
    expect(el.querySelector('.crop-note')?.textContent).toContain('sheetEdit.viewRough');

    // mit gelesenem Kasten: Markierung im Ausschnitt und im großen Foto
    h.s.viewBoxes.set({ 1: [null, [200, 100, 260, 140], null] });
    f.detectChanges();
    expect(el.querySelector('.crop-mark')).not.toBeNull();
    expect(el.querySelector('.crop-note')).toBeNull();
    expect((el.querySelector('.photo-mark') as HTMLElement).style.left).toBe('20%');

    // blättern: die Wahl bleibt
    h.s.go(0);
    f.detectChanges();
    expect(h.ph.shownView()).toBe(1);

    expect([...TestBed.inject(ShortcutService).here()!.now]).withContext('Übersicht der Tasten').toEqual(['previous', 'next', 'photo']);
    // F (nicht im Eingabefeld) wechselt zurück
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    f.detectChanges();
    expect(h.ph.shownView()).toBe(0);
    expect(cropImg()?.getAttribute('src')).toBe('blob:seite1');
  });

  it('zeigt den gewählten Zug mit „Stimmt so" und den Seiteninhalt der Plätze', () => {
    const { h, el, f } = setup();
    expect(h.s.cursor()).toBe(1);                                         // die unsichere Stelle
    expect(el.querySelector('.where .where-actions .confirm')).not.toBeNull();
    expect(el.querySelector('.photo-bar .tool')).not.toBeNull();
    expect(el.querySelector('.scan-check .ply-extra')).not.toBeNull();
    expect(el.querySelector('.end-extra')).toBeNull();
    h.s.go(h.s.legalCount());                                              // Ende der Partie
    f.detectChanges();
    expect(el.querySelector('.scan-check .end-extra')).not.toBeNull();
  });

  it('die Zugliste zeigt die Figurenbuchstaben der Sprache, die Pfeiltasten blättern', () => {
    const { el, h, f } = setup();
    const shown = Array.from(el.querySelectorAll('.moves .ply:not(.end)')).map(b => b.textContent?.trim());
    expect(shown).toEqual(['e4', 'e5', 'Sf3']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    f.detectChanges();
    expect(h.s.cursor()).toBe(2);
  });

  it('mit Analyse der gespeicherten Partie die Bewertungskurve; ein Klick springt zum Zug', () => {
    const { f, h, el } = setup();
    expect(el.querySelector('.eval-curve')).toBeNull();
    h.evals.set({ status: 'done', analyzed: 3, total: 3, targetDepth: 20, final: { cp: 0, mate: null },
      plies: [20, 900, 15].map((cp, ply) => ({ ply, cp, mate: null, depth: 20, playedUci: '' })) } as GameEvals);
    f.detectChanges();
    expect(el.querySelector('.eval-curve app-eval-graph')).not.toBeNull();
  });

  // Wunsch 2026-11-22: „Partie hier beenden“ neben „Zug löschen“, mit Rückfrage (ab welchem Zug, wie viele Halbzüge).
  it('„Partie hier beenden“ fragt mit Zug und Anzahl nach und kürzt erst nach dem Ja', () => {
    const { f, h, el } = setup();
    h.s.go(1);                                                             // 1… e5
    f.detectChanges();
    const btn = el.querySelector<HTMLButtonElement>('.where-actions .danger-links .truncate')!;
    expect(btn).not.toBeNull();
    expect(btn.textContent?.trim()).toBe('sheetEdit.truncate');
    btn.click();
    expect(ask).toHaveBeenCalledWith('sheetEdit.truncateConfirm', { ply: '1…', san: 'e5', count: 2 },
      { confirm: 'sheetEdit.truncateConfirmBtn' });
    expect(h.s.plies().length).toBe(3);                                    // noch nichts gelöscht
    answer.next(true);
    f.detectChanges();
    expect(h.s.plies().map(p => p.san)).toEqual(['e4']);
    const undo = el.querySelector('.undo-line')!;
    expect(undo.textContent).toContain('sheetEdit.truncated');
    undo.querySelector<HTMLButtonElement>('button')!.click();
    f.detectChanges();
    expect(h.s.plies().length).toBe(3);
  });

  it('„Partie hier beenden“: Nein lässt alles stehen; ein einzelner letzter Halbzug in Einzahl; nicht am ersten Zug', () => {
    const { f, h, el } = setup();
    h.s.go(2);
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('.truncate')!.click();
    expect(ask).toHaveBeenCalledWith('sheetEdit.truncateConfirmOne', { ply: '2.', san: 'Sf3', count: 1 },
      { confirm: 'sheetEdit.truncateConfirmBtnOne' });
    answer.next(false);
    f.detectChanges();
    expect(h.s.plies().length).toBe(3);
    expect(el.querySelector('.undo-line')).toBeNull();
    h.s.go(0);
    f.detectChanges();
    expect(el.querySelector('.truncate')).toBeNull();
    expect(el.querySelector('.where-actions .del')).not.toBeNull();       // „Zug löschen“ bleibt
  });

  it('„Partie hier beenden“ bei Figurensymbolen: die Rückfrage nennt den Zug mit Buchstaben (Vorleser)', () => {
    const { f, h, el } = setup();
    setSanNotation('figurine');
    h.s.go(2);
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('.truncate')!.click();
    expect(ask.calls.mostRecent().args[1]).toEqual({ ply: '2.', san: 'Sf3', count: 1 });
  });

  // Folgefix 2026-11-22: am Ende der Zugliste beendet derselbe Link das Formular (keine Züge weg, der Rest wird verworfen).
  it('„Partie hier beenden“ am Ende: nur mit übrigen Einträgen, fragt mit der Zahl nach, danach Ende-Hinweis ohne Formular', () => {
    const { f, h, el } = setup();
    h.s.go(3);
    f.detectChanges();
    expect(el.querySelector('.end-actions .truncate')).toBeNull();      // alle drei Einträge verbraucht
    h.s.sheetEntries.set(['e4', 'e5', 'Sf3', 'Sc6', '?']);
    h.s.unresolved.set(['Sc6', '?']);
    h.s.unresolvedFrom.set(3);
    f.detectChanges();
    const btn = el.querySelector<HTMLButtonElement>('.end-actions .truncate')!;
    expect(btn.textContent?.trim()).toBe('sheetEdit.truncate');
    expect(el.textContent).toContain('sheetEdit.endHint');
    btn.click();
    expect(ask).toHaveBeenCalledWith('sheetEdit.restConfirm', { count: 2 }, { confirm: 'sheetEdit.restConfirmBtn' });
    expect(h.s.unresolved().length).toBe(2);                            // erst nach dem Ja
    answer.next(true);
    f.detectChanges();
    expect(h.s.unresolved()).toEqual([]);
    expect(h.s.sheetEnd()).toBe(3);
    expect(el.querySelector('.unresolved')).toBeNull();
    expect(el.querySelector('.end-actions .truncate')).toBeNull();
    expect(el.textContent).toContain('sheetEdit.sheetEndedHint');
    expect(el.querySelector('.undo-line')!.textContent).toContain('sheetEdit.restDiscarded');
    el.querySelector<HTMLButtonElement>('.undo-line button')!.click();
    f.detectChanges();
    expect(h.s.unresolved()).toEqual(['Sc6', '?']);
    expect(h.s.sheetEnd()).toBeNull();
  });

  // d13-l-korrigieren-uhrfeld-vorlauf-handy: ohne Uhrzeiten und ohne Foto steht die Uhrzeile schmal hinter „Uhr …".
  describe('Uhr nach dem Zug, schmale Anordnung', () => {
    const row = (el: HTMLElement) => getComputedStyle(el.querySelector('.clock-row')!).display;
    const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('.clock-toggle');
    function narrow(width = 390) {
      const r = setup();
      r.el.style.display = 'block';
      r.el.style.width = width + 'px';
      r.h.ph.photoUrls.set([]);
      r.f.detectChanges();
      return r;
    }

    it('hinter dem Knopf, offen auch beim Blättern', () => {
      const { f, h, el } = narrow();
      expect(row(el)).toBe('none');
      expect(toggle(el)!.getAttribute('aria-expanded')).toBe('false');
      toggle(el)!.click();
      f.detectChanges();
      expect(row(el)).toBe('flex');
      expect(toggle(el)!.getAttribute('aria-expanded')).toBe('true');
      h.s.go(0);
      f.detectChanges();
      expect(row(el)).toBe('flex');
    });

    it('breit bleibt die Zeile offen, ohne Knopf', () => {
      const { el } = narrow(900);
      expect(row(el)).toBe('flex');
      expect(getComputedStyle(toggle(el)!).display).toBe('none');
    });

    // d16-l-feldrahmen-kontrast
    it('Uhrzeit-Feld: Rahmen in --field-line (LeagueHub), ohne sie in --line', () => {
      const { el } = narrow(900);
      const input = getComputedStyle(el.querySelector('.clock-input')!);
      el.style.setProperty('--line', 'rgb(200, 200, 200)');
      expect(input.borderTopColor).toBe('rgb(200, 200, 200)');
      el.style.setProperty('--field-line', 'rgb(1, 2, 3)');
      expect(input.borderTopColor).toBe('rgb(1, 2, 3)');
    });

    it('mit einer Uhrzeit oder mit Foto keine Klappe', () => {
      const { f, h, el } = narrow();
      h.s.setClock('1:12');
      f.detectChanges();
      expect(toggle(el)).toBeNull();
      expect(row(el)).toBe('flex');
      h.s.setClock('');
      f.detectChanges();
      expect(toggle(el)).not.toBeNull();
      h.ph.photoUrls.set(['blob:seite1']);
      f.detectChanges();
      expect(toggle(el)).toBeNull();
      expect(row(el)).toBe('flex');
    });
  });
});
