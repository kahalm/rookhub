import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PlanCompareViewComponent } from './plan-compare-view.component';
import { PlanOwnDrafts, newOwnKey } from './plan-own-drafts.store';
import { PlanOwnRuleComponent } from './plan-own-rule.component';
import { PlanPinTrayComponent } from './plan-pin-tray.component';
import { PlanPins } from './plan-pins.store';
import { PlanSavedStore } from './plan-saved.store';
import { PlanSetupsViewComponent } from './plan-setups-view.component';
import { PlanChapter, PlanCompare, SavedPlanRule } from './plans.models';
import { PlanSpotCardComponent } from './plan-spot-card.component';
import { defaultComparison, moveGroups, spotOfPlacement } from './plans.util';
import { testChapter } from './plans.util.spec';
import { inFrame } from '../../../testing/phone-frame';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('Pläne: eigene Regel, Aufbau, Zugvergleich', () => {
  const saves: { key: string; change: Record<string, unknown> }[] = [];
  const released: number[] = [];

  beforeEach(() => {
    saves.length = released.length = 0;
    const store = {
      locked: () => false,
      save: (key: string, change: Record<string, unknown>, done?: () => void) => { saves.push({ key, change }); done?.(); },
      release: (s: SavedPlanRule) => released.push(s.id),
    };
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), provideNoopAnimations(), provideHttpClient(), provideHttpClientTesting(), PlanPins, PlanOwnDrafts,
        { provide: PlanSavedStore, useValue: store }, { provide: ConfirmService, useValue: { ask: () => of(true) } }],
    });
  });

  it('spotOfPlacement findet die erste Linie und zählt die übrigen', () => {
    const c = testChapter();
    const fen = c.lines[0].moves[0].fen;
    const spot = spotOfPlacement(c, fen)!;
    expect([spot.line, spot.ply]).toEqual([0, 0]);
    expect(spot.lines).toBe(c.lines.filter(l => l.moves.some(m => m.fen === fen)).length);
    expect(spotOfPlacement(c, '8/8/8/8/8/8/8/8')).toBeNull();
  });

  it('moveGroups nennt jeden Zug einmal, die Vorbelegung zwei erste Züge derselben Figur', () => {
    const c = testChapter();
    const sans = moveGroups(c).flatMap(g => g.moves.map(m => m.san));
    expect(new Set(sans).size).toBe(sans.length);
    expect(defaultComparison(c)).toEqual(['Be7', 'Bb4+']);
  });

  it('Belegkarte: Fußzeile mit Trennpunkt, Name gekürzt, Fuß und Anpinn-Knopf in einer Reihe auf gleicher Höhe', () => {
    const c = testChapter();
    c.lines[1].name = 'Eine Linie mit einem sehr langen Namen, der nie in eine Karte passt';
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:160px 160px;gap:12px';
    document.body.appendChild(grid);
    const fixtures = [7, 4].map((ply, i) => {
      const f = TestBed.createComponent(PlanSpotCardComponent);
      f.componentRef.setInput('chapter', { ...c, commonPlies: i ? 4 : 0 });
      f.componentRef.setInput('spot', { line: 1, ply, lines: 2 });
      f.detectChanges();
      return f;
    });
    fixtures.forEach(f => grid.appendChild(f.nativeElement));   // erst jetzt: createComponent räumt die vorige Wurzel ab
    try {
      const cards = fixtures.map(f => f.nativeElement as HTMLElement);
      const box = (card: HTMLElement, sel: string) => card.querySelector(sel)!.getBoundingClientRect();
      expect(box(cards[0], '.seq').height).withContext('Zugfolgen verschieden lang').toBeGreaterThan(box(cards[1], '.seq').height);
      for (const card of cards) {
        const foot = card.querySelector('.foot')!;
        expect(foot.classList).toContain('rh-dots');
        expect(foot.children.length).toBe(2);
        expect(getComputedStyle(foot.children[1], '::before').content).toBe('"·"');
        expect(getComputedStyle(foot.children[1]).overflow).toBe('visible');
        expect(box(card, '.name').right).toBeLessThanOrEqual(box(card, '.pin').left + 4);
        const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
        expect(Math.abs(mid(box(card, '.n')) - mid(box(card, '.pin')))).toBeLessThanOrEqual(4);
      }
      expect(box(cards[0], '.foot').bottom).toBeCloseTo(box(cards[1], '.foot').bottom, 0);
    } finally {
      fixtures.forEach(f => f.destroy());
      grid.remove();
    }
  });

  function own(item: SavedPlanRule | null) {
    const fixture = TestBed.createComponent(PlanOwnRuleComponent);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.componentRef.setInput('item', item);
    fixture.detectChanges();
    return fixture;
  }

  it('neue eigene Regel: Text ist Pflicht, angepinnte Bretter werden als Stellungen angehängt', () => {
    const c = testChapter();
    TestBed.inject(PlanPins).toggle({ line: 0, ply: 1, lines: 1 });
    TestBed.inject(PlanOwnDrafts).open(c.chapter, null);
    const fixture = own(null);
    const submit = fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
    expect(submit.disabled).toBeTrue();

    fixture.componentInstance.patch({ text: '  Erst der Läufer ' });
    fixture.componentInstance.attach();
    fixture.detectChanges();
    expect(submit.disabled).toBeFalse();
    expect(fixture.nativeElement.querySelectorAll('app-plan-spot-card').length).toBe(1);
    expect(fixture.componentInstance.attachable()).toEqual([]);
    fixture.componentInstance.save();

    expect(saves[0].key).toMatch(/^x\|[A-Za-z0-9-]{1,40}$/);
    expect(saves[0].change).toEqual({ dismissed: false, text: 'Erst der Läufer', note: null, positions: [c.lines[0].moves[1].fen] });
    expect(TestBed.inject(PlanOwnDrafts).get(c.chapter, null)).toBeNull();
    expect(newOwnKey()).not.toBe(newOwnKey());
  });

  it('eigene Regel: der gesperrte Knopf und der leere Anhang nennen ihren Grund', () => {
    const c = testChapter();
    TestBed.inject(PlanOwnDrafts).open(c.chapter, null);
    const fixture = own(null);
    const q = (sel: string) => fixture.nativeElement.querySelector(sel) as HTMLElement | null;
    const hint = () => text(q('.attach .hint'));
    expect(hint()).toBe('plans.own.attachHint');
    expect(text(q('.hint.required'))).toBe('plans.own.textRequired');
    TestBed.inject(PlanPins).toggle({ line: 0, ply: 1, lines: 1 });
    fixture.componentInstance.attach();
    fixture.componentInstance.patch({ text: 'Satz' });
    fixture.detectChanges();
    expect(q('.hint.required')).toBeNull();
    expect(hint()).toBe('plans.own.attachAll');
    fixture.componentInstance.patch({ positions: Array.from({ length: 12 }, (_, i) => `8/8/8/8/8/8/8/${i}`) });
    fixture.detectChanges();
    expect(hint()).toBe('plans.own.attachFull');
  });

  it('gespeicherte eigene Regel: zeigt Satz und fehlende Belege, bearbeiten behält die Bretter, löschen fragt nach', () => {
    const gone = '8/8/8/8/8/8/8/8';
    const item: SavedPlanRule = {
      id: 4, key: 'x|1', dismissed: false, text: 'Mein Satz', note: 'Notiz', updatedAt: '', positions: [gone],
      rule: { key: 'x|1', group: 'x|1', kind: 'own', san: '', negated: false, hits: 0, total: 1, missed: 0, base: 0, level: 99, weak: false,
        evidence: [], exceptions: [], counter: [], otherwise: [] },
    };
    const fixture = own(item);
    expect(text(fixture.nativeElement.querySelector('.sentence'))).toBe('Mein Satz');
    expect(text(fixture.nativeElement.querySelector('.gone'))).toBe('plans.own.boardsLeft');
    fixture.componentInstance.edit(item);
    fixture.detectChanges();
    expect(text(fixture.nativeElement.querySelector('.attached .gone'))).toBe('plans.own.boardGone');
    fixture.componentInstance.save();
    expect(saves[0]).toEqual({ key: 'x|1', change: { dismissed: false, text: 'Mein Satz', note: 'Notiz', positions: [gone] } });
    expect(fixture.componentInstance.editing()).toBeFalse();
    fixture.componentInstance.remove(item);
    expect(released).toEqual([4]);
  });

  it('offene Formulare gehören zu ihrem Kapitel und überleben, dass die Ansicht verschwindet', async () => {
    const drafts = TestBed.inject(PlanOwnDrafts);
    const fixture = own(null);
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
    drafts.open(testChapter().chapter, null);
    fixture.detectChanges();
    await fixture.whenStable();   // das Formular meldet seine Felder erst danach an
    const input = fixture.nativeElement.querySelector('input[name=text]') as HTMLInputElement;
    input.value = 'Halber Satz';
    input.dispatchEvent(new Event('input'));
    const key = drafts.get(testChapter().chapter, null)!.key;
    fixture.destroy();

    const again = own(null);
    expect(again.componentInstance.draft()).toEqual({ key, text: 'Halber Satz', note: '', positions: [] });
    again.componentRef.setInput('chapter', { ...testChapter(), chapter: 'Anderes' });
    again.detectChanges();
    expect(again.nativeElement.querySelector('form')).toBeNull();
    again.componentInstance.save();
    expect(saves).toEqual([]);
  });

  it('Aufbau: je Karte Züge des Gegners, eingekreiste Felder und hervorgehobene eigene Züge', () => {
    const chapter: PlanChapter = { ...testChapter(), setups: [
      { steps: [{ ply: 2, san: 'c4' }], lines: 2, spot: { line: 0, ply: 1, lines: 2 }, marks: ['f6'],
        always: [{ san: 'Nf6', distinct: true }, { san: 'e6', distinct: false }], sometimes: [] },
      { steps: [], lines: 1, spot: { line: 1, ply: 1, lines: 1 }, marks: [], always: [], sometimes: [{ san: 'd5', distinct: false }] },
    ] };
    const fixture = TestBed.createComponent(PlanSetupsViewComponent);
    fixture.componentRef.setInput('chapter', chapter);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect([...el.querySelectorAll('h2')].map(text)).toEqual(['2.c4', 'plans.setups.all']);
    expect(fixture.componentInstance.cards()[0].marks).toEqual([{ from: 'f6', to: 'f6', brush: 'yellow' }]);
    expect([...el.querySelectorAll('.distinct')].map(text)).toEqual(['…Nf6']);
    (el.querySelector('button.pin') as HTMLButtonElement).click();
    expect(TestBed.inject(PlanPins).pins()).toEqual([{ line: 0, ply: 1 }]);
  });

  function compare(moves: string[]) {
    const fixture = TestBed.createComponent(PlanCompareViewComponent);
    fixture.componentRef.setInput('repertoireId', 7);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.componentRef.setInput('moves', moves);
    fixture.detectChanges();
    return fixture;
  }

  it('Zugvergleich: fragt die Vorbelegung ab, zeigt erst deutliche Unterschiede und nie den eigenen Zug als Grund', () => {
    const fixture = compare([]);
    const http = TestBed.inject(HttpTestingController);
    const req = http.expectOne(r => r.url === '/api/repertoires/7/plans/compare');
    // „+“ muss kodiert sein, sonst kommt beim Server ein Leerzeichen an.
    expect(req.request.urlWithParams).toContain('moves=Be7&moves=Bb4%2B');
    const data: PlanCompare = {
      columns: [{ san: 'Be7', positions: 2, lines: 3, spots: [{ line: 0, ply: 1, lines: 1 }] }, { san: 'Bb4+', positions: 1, lines: 1, spots: [] }],
      rows: [{ feature: 'o:Nc3', counts: [0, 1], strong: true }, { feature: 'm:Be7', counts: [null, 0], strong: false }],
    };
    req.flush(data);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect([...el.querySelectorAll('tbody tr')].map(r => [...r.children].map(text))).toEqual([['plans.feature.white.N', '0 / 2', '1 / 1']]);
    expect([...el.querySelectorAll('thead th')].map(h => getComputedStyle(h).whiteSpace)).toEqual(['normal', 'nowrap', 'nowrap']);
    expect(el.querySelector('button.more')!.getBoundingClientRect().left).toBeGreaterThanOrEqual(el.getBoundingClientRect().left - 8.5);
    (el.querySelector('button.more') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('tbody tr').length).toBe(2);
    expect(text(el.querySelector('td.self'))).toBe('–');
    http.verify();
  });

  it('Zugvergleich und angepinnte Bretter: was seitlich rollt, zeigt den Weiterscroll-Schatten; am Handy rollt der Kasten, nicht die Seite (d16)', () => {
    const fixture = compare([]);
    const spots = [{ line: 0, ply: 1, lines: 1 }];
    TestBed.inject(HttpTestingController).expectOne(r => r.url === '/api/repertoires/7/plans/compare').flush({
      columns: [{ san: 'Be7', positions: 2, lines: 3, spots }, { san: 'Bb4+', positions: 1, lines: 1, spots }],
      rows: [{ feature: 'o:Nc3', counts: [0, 1], strong: true }] });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.scroll').classList).toContain('rh-scroll-hint-x');
    inFrame(fixture.nativeElement, 390, root => {
      root.style.display = 'block';
      const cols = root.querySelector('.cols.rh-scroll-hint-x')!;
      expect(cols.scrollWidth).toBeGreaterThan(cols.clientWidth);
      expect(root.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    });

    TestBed.inject(PlanPins).toggle({ line: 0, ply: 1, lines: 1 });
    const tray = TestBed.createComponent(PlanPinTrayComponent);
    tray.componentRef.setInput('chapter', testChapter());
    tray.detectChanges();
    expect(tray.nativeElement.querySelector('.boards').classList).toContain('rh-scroll-hint-x');
  });

  it('Zugvergleich: gibt es mehr Stellungen als mitkommen, verspricht der Knopf nicht alle', () => {
    const fixture = compare([]);
    const spots = Array.from({ length: 5 }, (_, ply) => ({ line: 0, ply, lines: 1 }));
    TestBed.inject(HttpTestingController).expectOne(r => r.url === '/api/repertoires/7/plans/compare')
      .flush({ columns: [{ san: 'Be7', positions: 57, lines: 60, spots }, { san: 'Bb4+', positions: 5, lines: 5, spots }], rows: [] });
    fixture.detectChanges();
    expect([...fixture.nativeElement.querySelectorAll('section button.more')].map(text)).toEqual(['plans.pieces.showSome', 'plans.pieces.showAll']);
  });

  it('Zugvergleich: mit nur einem Zug keine Anfrage, unbekannte Züge fallen heraus', () => {
    const fixture = compare(['Be7', 'Qh4']);
    expect(fixture.componentInstance.selected()).toEqual(['Be7']);
    TestBed.inject(HttpTestingController).expectNone(() => true);
    expect(text(fixture.nativeElement.querySelector('.empty-state'))).toBe('plans.compare.tooFew');
  });
});
