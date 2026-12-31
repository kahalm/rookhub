import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslationObject, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { inFrame } from '../../testing/phone-frame';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { TablebaseService } from '../analysis/tablebase.service';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { EndgameDuelComponent } from './endgame-duel.component';
import { DuelKind, DuelSide } from './endgame-duels';
import { EndgameGuide } from './endgame-guide';
import { EndgamePlayComponent } from './endgame-play.component';
import { queenRookTables } from './endgame-queen-rook';
import { tablesFor } from './endgame-tables';
import { EndgameTablesService } from './endgame-tables.service';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const dialog = () => document.querySelector<HTMLElement>('app-endgame-guide-dialog')!;
const all = (sel: string) => Array.from(dialog().querySelectorAll(sel));

describe('Endspieltrainer: „So geht’s“ in der Übung', () => {
  const texts: Record<string, TranslationObject> = {};
  let guide: EndgameGuide;
  let push: jasmine.Spy;
  let http: HttpTestingController;

  beforeAll(async () => {
    for (const l of ['de', 'hu']) texts[l] = await loadTranslations(l);
    guide = await (await fetch('/assets/endgames/guide.de.json')).json();
  });
  beforeEach(() => {
    localStorage.removeItem('rookhub_endgames_0');
    push = spyOn(history, 'pushState');
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        provideRouter([{ path: 'endgames/:theme', component: EndgamePlayComponent }, { path: 'endgames/duel/:duel', component: EndgameDuelComponent }]),
        { provide: EndgameTablesService, useValue: { load: () => Promise.resolve(tablesFor('q')), loadQueenRook: () => Promise.resolve(queenRookTables()) } },
        { provide: TablebaseService, useValue: { lookup: () => of({ status: 'unavailable', category: null, moves: [] }), forget: () => undefined } }],
    });
    http = TestBed.inject(HttpTestingController);
    applyTranslations('de', texts['de']);
  });
  afterEach(async () => {
    TestBed.inject(MatDialog).closeAll();
    await new Promise(r => setTimeout(r));
    localStorage.removeItem('rookhub_endgames_0');
  });

  async function open<T>(url: string, type: new () => T) {
    const h = await RouterTestingHarness.create();
    const cmp = await h.navigateByUrl(url, type);
    const settle = async () => { await new Promise(r => setTimeout(r)); h.detectChanges(); await new Promise(r => setTimeout(r)); h.detectChanges(); };
    await settle();
    const press = async () => { h.routeNativeElement!.querySelector<HTMLButtonElement>('app-endgame-guide-button button')!.click(); await settle(); };
    const show = async (lang = 'de') => { await press(); http.match(`/assets/endgames/guide.${lang}.json`).forEach(r => r.flush(guide)); await settle(); };
    return { h, cmp, settle, press, show, f: h.fixture as ComponentFixture<unknown>, el: h.routeNativeElement! };
  }
  const key = (k: string, target: Element = dialog()) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

  it('Ziel, Schritte mit Diagramm, Beispiel und typische Fehler; Züge mit deutschen Figurenbuchstaben', async () => {
    const { show } = await open('/endgames/queen', EndgamePlayComponent);
    await show();
    expect(text(dialog().querySelector('h2'))).toBe('So geht’s');
    expect(text(dialog().querySelector('.names'))).toBe('König und Dame');
    expect(text(dialog().querySelector('.goal'))).toBe('Ziel: ' + guide['queen'].goal);
    expect(dialog().querySelector('.hint')).withContext('bei der Dame selbstverständlich').toBeNull();
    expect(all('h3').map(text)).toEqual(['Schritt für Schritt', 'Typische Fehler']);
    expect(all('.steps h4').map(text)).toEqual(guide['queen'].steps.map((s, i) => `${i + 1}. ${s.title}`));
    expect(all('.mistakes .text').map(text)).toEqual(guide['queen'].mistakes.map(m => m.text));
    const first = dialog().querySelector('app-endgame-guide-diagram [role=img]')!;
    expect(first.getAttribute('aria-label')).toBe('Weiß: Ke1, Dc6. Schwarz: Ke5. Schwarz am Zug.');
    expect(text(dialog().querySelector('.mv'))).toBe('1. Dc6');
    expect(push).withContext('Zurück-Taste schließt nur den Dialog').toHaveBeenCalledTimes(1);
  });

  it('Pfeile und Kreise stehen auf den Diagrammen', async () => {
    const { show } = await open('/endgames/queen', EndgamePlayComponent);
    await show();
    await new Promise(r => setTimeout(r, 100));
    const shapes = dialog().querySelector('app-endgame-guide-diagram .cg-shapes')!;
    expect(shapes.querySelectorAll('line').length).toBe(guide['queen'].steps[0].arrows!.length);
    expect(shapes.querySelectorAll('circle').length).toBe(guide['queen'].steps[0].circles!.length);
  });

  it('die laufende Übung bleibt unverändert, Tasten gehen nur ans Beispiel', async () => {
    const { cmp, f, show, settle, el } = await open('/endgames/queen', EndgamePlayComponent);
    (cmp as unknown as { begin(s: { fen: string; shortest: number }): void }).begin({ fen: '8/8/8/4k3/8/8/8/4K2Q w - - 0 1', shortest: 8 });
    f.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance.moveMade.emit({ orig: 'h1', dest: 'c6' });
    cmp.takeBack();
    f.detectChanges();
    const before = cmp.view()!;
    await show();
    dialog().querySelector('app-endgame-guide-example')!.scrollIntoView();
    key('ArrowRight'); key('ArrowRight'); await settle();
    expect(text(dialog().querySelector('.comment strong'))).toBe('1… Kf5');
    key('Home'); await settle();
    expect(text(dialog().querySelector('.mv.on'))).withContext('Pos1 ohne Fokus im Beispiel rollt den Text').toBe('Kf5');
    key('ArrowRight', el.querySelector('app-puzzle-board')!); await settle();
    dialog().querySelector<HTMLElement>('mat-dialog-actions button')!.click();
    await new Promise(r => setTimeout(r, 300)); await settle();
    expect(document.querySelector('app-endgame-guide-dialog')).toBeNull();
    expect(cmp.view()).toBe(before);
    expect(before.takebacks).toBe(1);
    expect(cmp.progress().solved).toBe(0);
  });

  it('Beispiel: vor, zurück, Anfang, Zug antippen; am Ende gesperrt, ohne den Fokus zu verlieren', async () => {
    const { show, settle } = await open('/endgames/queen', EndgamePlayComponent);
    await show();
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));   // Rückfrage vor Anfang/Ende (1.243.4)
    const press = async (cls: string) => { const b = dialog().querySelector<HTMLButtonElement>(`.nav .${cls}`)!; b.focus(); b.click(); await settle(); return b; };
    expect(text(dialog().querySelector('.comment'))).toBe('Weiß am Zug');
    expect((await press('nav-next')).getAttribute('aria-label')).toBe('Nächster Zug');
    expect(text(dialog().querySelector('.comment'))).toBe('1. Dc6' + guide['queen'].example.moves[0].text);
    (all('.mv').at(-1) as HTMLButtonElement).click(); await settle();
    expect(text(dialog().querySelector('.comment strong'))).toBe('8. Dg5#');
    const next = await press('nav-next');
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(next);
    await press('nav-prev');
    expect(text(dialog().querySelector('.mv.on'))).toBe('Kh5');
    await press('nav-start');
    expect(dialog().querySelector('.mv.on')).toBeNull();
    key('End', next); await settle();
    expect(text(dialog().querySelector('.mv.on'))).toBe('8. Dg5#');
    const tap = async (side: string) => { dialog().querySelector<HTMLElement>('.tap-box .board-tap-' + side)!.click(); await settle(); };
    await tap('next');
    expect(text(dialog().querySelector('.mv.on'))).toBe('8. Dg5#');
    await tap('prev');
    expect(text(dialog().querySelector('.mv.on'))).toBe('Kh5');
  });

  it('Etappen: je eine eigene Anleitung mit Hinweis auf gespiegelte Stellungen', async () => {
    const { cmp, f, show } = await open('/endgames/bishop-knight', EndgamePlayComponent);
    cmp.stage.set('w');
    f.detectChanges();
    await show();
    expect(text(dialog().querySelector('.names'))).toContain('W-Manöver');
    expect(text(dialog().querySelector('.goal'))).toContain(guide['bishop-knight-w'].goal);
    expect(text(dialog().querySelector('.hint'))).toContain('gespiegelt oder gedreht');
  });

  const duel = async (id: string, side: DuelSide, kind: DuelKind, lang = 'de') => {
    const o = await open(`/endgames/duel/${id}`, EndgameDuelComponent);
    o.cmp.side.set(side);
    o.cmp.kind.set(kind);
    o.h.detectChanges();
    await o.show(lang);
    return o;
  };

  it('Duell: der Zusatz der Startstellung steht vor den Grundlagen, Bretter aus der Sicht des Verteidigers', async () => {
    await duel('rook-bishop', 'weak', 'cochrane');
    expect(all('h3').map(text)).toEqual(['Startstellung: Cochrane', 'Grundlagen', 'Typische Fehler']);
    const unit = guide['rook-bishop-weak'];
    expect(all('.steps h4').map(e => text(e).replace(/^\d\. /, ''))).toEqual([...unit.kinds!.cochrane!.steps, ...unit.steps].map(s => s.title));
    expect(all('app-endgame-guide-example').length).toBe(2);
    expect(all('.cg-wrap').length).toBeGreaterThan(5);
    expect(all('.cg-wrap').every(b => b.classList.contains('orientation-black'))).toBeTrue();
  });

  it('„Trotzdem gewinnen“ hat ein eigenes Ziel; der Zug, der das Ergebnis kippt, ist mit Wort und Zeichen benannt', async () => {
    const { settle } = await duel('rook-knight', 'strong', 'anyway');
    expect(text(dialog().querySelector('.goal'))).toContain(guide['rook-knight-strong-anyway'].goal);
    const move = dialog().querySelector<HTMLButtonElement>('.mv.mistake')!;
    expect(text(move)).toMatch(/^1… Ta6\?$/);
    move.click(); await settle();
    expect(text(dialog().querySelector('.comment .move'))).toBe('error_outline1… Ta6?Fehler');
  });

  it('Ladefehler mit Wiederholen; andere Sprachen bekommen den englischen Inhalt', async () => {
    const { press, settle } = await open('/endgames/queen', EndgamePlayComponent);
    applyTranslations('hu', texts['hu']);
    await press();
    http.expectOne('/assets/endgames/guide.en.json').flush(null, { status: 404, statusText: 'x' });
    await settle();
    expect(dialog().querySelector('app-load-error')).not.toBeNull();
    dialog().querySelector<HTMLButtonElement>('app-load-error .retry')!.click();
    await settle();
    expect(dialog().querySelector('app-load-error')).toBeNull();
    http.expectOne('/assets/endgames/guide.en.json').flush(guide);
    await settle();
    expect(dialog().querySelector('.goal span')!.getAttribute('lang')).toBe('en');
    expect(all('.steps li').length).toBe(guide['queen'].steps.length);
  });

  it('„Wiederholen“ nach einem Ladefehler: der Fokus geht auf den Inhalt und bleibt dort, wenn der Text da ist', async () => {
    const { press, settle } = await open('/endgames/queen', EndgamePlayComponent);
    await press();
    http.expectOne('/assets/endgames/guide.de.json').flush(null, { status: 503, statusText: 'x' });
    await settle();
    const button = dialog().querySelector<HTMLButtonElement>('app-load-error .retry')!;
    button.focus(); button.click(); await settle();
    expect(button.isConnected).toBeFalse();
    expect(document.activeElement).withContext('während des Ladens').toBe(dialog().querySelector('.guide'));
    http.expectOne('/assets/endgames/guide.de.json').flush(guide); await settle();
    expect(all('.steps li').length).toBe(guide['queen'].steps.length);
    expect(document.activeElement).withContext('Text da').toBe(dialog().querySelector('.guide'));
  });

  it('Bretter sind reine Anzeige: Wischen auf einer Figur rollt den Text; Knöpfe bleiben bedienbar, kein Vollbild ohne Blätterknöpfe', async () => {
    const { show } = await open('/endgames/queen', EndgamePlayComponent);
    await show();
    const boards = all('cg-board'), events = (el: Element) => getComputedStyle(el).pointerEvents;
    expect(boards.length).toBeGreaterThan(3);
    expect(boards.map(events).every(e => e === 'none')).toBeTrue();
    const example = dialog().querySelector('app-endgame-guide-example')!;
    expect(Array.from(example.querySelectorAll('button')).map(events).every(e => e === 'auto')).toBeTrue();
    expect(example.querySelector('[data-testid="board-flip-btn"], app-board-tools button')).not.toBeNull();
    expect(example.querySelector('.board-fs-btn')).toBeNull();
  });

  it('Felder, auf denen es schiefgeht, tragen ein Kreuz statt eines grünen Kreises', async () => {
    await duel('queen-rook', 'weak', 'philidor');
    await new Promise(r => setTimeout(r, 100));
    const board = all('app-endgame-guide-diagram')[1];
    expect(guide['queen-rook-weak'].kinds!.philidor!.steps[1].circlesBad).toEqual(['g7', 'e7', 'b2']);
    expect(board.querySelectorAll('.cg-custom-svgs path[stroke="#882020"]').length).toBe(3);
    expect(board.querySelectorAll('.cg-shapes circle').length).toBe(0);
  });

  it('auch kleine Bretter (UI-Größe 200 %) zeigen Koordinaten, weil der Text Felder nennt', async () => {
    const { show } = await open('/endgames/queen', EndgamePlayComponent);
    await show();
    for (const b of all('.cg-wrap')) {
      b.classList.add('cg-mini');
      expect(Array.from(b.querySelectorAll('coords')).map(c => getComputedStyle(c).display)).toEqual(['flex', 'flex']);
    }
  });

  // Über den Dialog gesucht: ein früherer Test kann einen leeren Overlay-Kasten vor unserem hinterlassen.
  for (const [w, h] of [[390, 844], [312, 675], [195, 422], [740, 360], [844, 390], [700, 450], [1366, 768]]) {
    it(`${w} × ${h}: „Schließen“ ist sofort zu sehen, Brett und Blätterknöpfe passen zusammen in den sichtbaren Teil`, async () => {
      const { show } = await open('/endgames/queen', EndgamePlayComponent);
      await show();
      const m = inFrame(dialog().closest<HTMLElement>('.cdk-overlay-container')!, w, root => {
        const box = (sel: string) => root.querySelector(sel)!.getBoundingClientRect();
        const panel = box('.mat-mdc-dialog-panel'), nav = box('.nav'), beside = nav.height > nav.width;
        // Auf rollenden Seiten bleibt der Rollbalken stehen, wie überall bei Dialogen.
        return { window: [root.ownerDocument.documentElement.clientWidth, h], panel: [panel.width, panel.height], close: box('mat-dialog-actions button').bottom, guide: root.querySelector('.guide')!.clientHeight,
          // 24 px Brettzeile; das kopierte Brett behält seine Pixel, deshalb zählt die Breite des Kastens.
          need: beside ? box('app-endgame-guide-example app-chess-board').width + 24 : box('app-endgame-guide-example .board').width + 24 + nav.height,
          diagram: box('.diagram').width };
      }, h);
      if (w < 600 || h < 600) expect(m.panel).toEqual(m.window); else expect(m.panel[0]).toBe(760);
      expect(m.close).toBeLessThanOrEqual(h);
      expect(m.need).toBeLessThanOrEqual(m.guide);
      expect(m.diagram).toBeLessThan(m.guide);
      expect(m.diagram).toBeGreaterThanOrEqual(120);
    });
  }

  for (const w of [195, 240, 260, 312, 360]) {
    it(`Kopf der Übung bei ${w} px: kein Titel in Buchstabenreihen, der Knopf passt in die Zeile`, async () => {
      const { el } = await open('/endgames/queen', EndgamePlayComponent);
      for (const title of ['König und Dame', 'Turm und Springer gegen Turm', 'König, Läufer und Springer']) {
        el.querySelector('.header h1')!.firstChild!.textContent = title;
        const m = inFrame(el.querySelector<HTMLElement>('.play-page')!, w, root => {
          const h1 = root.querySelector<HTMLElement>('h1')!, header = root.querySelector('.header')!.getBoundingClientRect();
          const word = h1.cloneNode() as HTMLElement;
          word.style.cssText = 'position:absolute;white-space:nowrap';
          h1.parentElement!.appendChild(word);
          const longest = Math.max(...title.split(' ').map(t => { word.textContent = t; return word.getBoundingClientRect().width; }));
          word.remove();
          return { h1: h1.getBoundingClientRect().width, longest, button: root.querySelector('app-endgame-guide-button')!.getBoundingClientRect().right, right: header.right };
        });
        expect(m.h1).withContext(title).toBeGreaterThanOrEqual(m.longest);
        expect(m.button).withContext(title).toBeLessThanOrEqual(m.right + 1);
      }
    });
  }

  it('200 % UI-Größe (195 px): die vier Blätterknöpfe passen nebeneinander, der Dialog rollt nicht seitlich', async () => {
    const { show } = await open('/endgames/queen', EndgamePlayComponent);
    await show();
    const m = inFrame(dialog().closest<HTMLElement>('.cdk-overlay-container')!, 195, root => {
      // Material öffnet den Dialog von 80 % aus: unter Last fiel die Messung in die Bewegung (34,2 statt 36 px).
      root.querySelectorAll<HTMLElement>('*').forEach(e => { e.style.transition = e.style.animation = 'none'; });
      root.querySelectorAll<HTMLElement>('.mat-mdc-dialog-inner-container').forEach(e => { e.style.transform = 'none'; });
      // Chessground schreibt feste Pixelmaße, im Browser richtet sich das Brett nach seinem Kasten.
      root.querySelectorAll('app-chess-board, app-endgame-guide-diagram').forEach(b => b.replaceChildren());
      const g = root.querySelector<HTMLElement>('.guide')!, buttons = Array.from(root.querySelectorAll('.nav button')).map(b => b.getBoundingClientRect());
      return { scroll: g.scrollWidth, client: g.clientWidth, rows: new Set(buttons.map(b => b.top)).size, narrowest: Math.min(...buttons.map(b => b.width)), height: buttons[0].height };
    }, 422, true);
    expect(m.scroll).toBeLessThanOrEqual(m.client);
    expect(m.rows).toBe(1);
    expect(m.narrowest).toBeGreaterThanOrEqual(36);
    expect(m.height).toBe(48);
  });

  it('schmal: der Inhalt läuft auf 360 px nicht über', async () => {
    await duel('queen-rook', 'strong', 'third');
    const [scroll, client] = inFrame(dialog(), 360, root => {
      const g = root.querySelector<HTMLElement>('.guide')!;
      g.style.scrollbarWidth = 'none';   // am Handy liegt der Rollbalken über dem Inhalt
      return [g.scrollWidth, g.clientWidth];
    });
    expect(client).toBeGreaterThan(300);
    expect(scroll).toBeLessThanOrEqual(client + 1);
  });
});
