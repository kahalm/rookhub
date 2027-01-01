import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PLANS_LEVEL_KEY, RepertoirePlansComponent } from './repertoire-plans.component';
import { PlanChapters } from './plans.models';
import { testChapter } from './plans.util.spec';
import { inFrame } from '../../../testing/phone-frame';
import { useRealTranslations } from '../../../testing/real-translations';

const CHAPTERS: PlanChapters = {
  repertoireName: 'Erfundenes Repertoire',
  chapters: [{ name: 'Erfundenes Kapitel', lines: 3, color: 'b' }, { name: '?', lines: 1, color: 'b' }],
};

describe('RepertoirePlansComponent', () => {
  let http: HttpTestingController;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  function create(params: Record<string, string> = {}) {
    query = new BehaviorSubject(convertToParamMap(params));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService(),
        { provide: ActivatedRoute, useValue: {
          snapshot: { paramMap: convertToParamMap({ id: '7' }), get queryParamMap() { return query.value; } },
          queryParamMap: query,
        } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(RepertoirePlansComponent);
    fixture.detectChanges();
    return fixture;
  }
  /** Die Anfrage nach dem Kapitel; die nach seinen festgehaltenen Regeln geht mit hinaus und bekommt hier ihre Antwort. */
  const chapterRequest = (name: string, saved: unknown[] = []) => {
    http.expectOne(r => r.url === '/api/repertoires/7/plans/rules' && r.params.get('chapter') === name).flush(saved);
    return http.expectOne(r => r.url === '/api/repertoires/7/plans' && r.params.get('chapter') === name);
  };

  afterEach(() => {
    http.verify();
    localStorage.removeItem(PLANS_LEVEL_KEY);
  });

  it('Ansicht aus der Adresse: „Merkregeln“ statt der Figuren, Unbekanntes fällt auf die Figuren zurück', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-plan-rules-view')).not.toBeNull();
    expect(el.querySelector('app-plan-piece-view')).toBeNull();
    query.next(convertToParamMap({ view: 'x' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.view()).toBe('pieces');
    expect(el.querySelector('app-plan-piece-view')).not.toBeNull();
  });

  it('Merkregeln eines verschwundenen Kapitels: Hinweis, übernehmen und löschen mit Rückfrage, danach neu geladen', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ ...CHAPTERS, orphans: [{ chapter: 'Alt', rules: 2 }, { chapter: '?', rules: 1 }] });
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));
    expect(el.querySelectorAll('.orphan').length).toBe(2);
    el.querySelector<HTMLButtonElement>('.orphan .move')!.click();
    http.expectNone('/api/repertoires/7/plans/rules/move');
    ask.and.returnValue(of(true));
    el.querySelector<HTMLButtonElement>('.orphan .move')!.click();
    expect(ask.calls.mostRecent().args[1]).toEqual({ count: 2, from: 'Alt', to: 'Erfundenes Kapitel' });
    const move = http.expectOne('/api/repertoires/7/plans/rules/move');
    expect(move.request.body).toEqual({ from: 'Alt', to: 'Erfundenes Kapitel' });
    move.flush([{ chapter: '?', rules: 1 }]);
    http.expectOne(r => r.method === 'GET' && r.url === '/api/repertoires/7/plans/rules').flush([]);
    fixture.detectChanges();
    expect(el.querySelectorAll('.orphan').length).toBe(1);

    el.querySelector<HTMLButtonElement>('.orphan .delete')!.click();
    http.expectOne(r => r.method === 'DELETE' && r.params.get('chapter') === '?').flush([]);
    http.expectOne(r => r.method === 'GET' && r.url === '/api/repertoires/7/plans/rules').flush([]);
    fixture.detectChanges();
    expect(el.querySelector('.orphan')).toBeNull();
  });

  it('Regler: die Stellung bleibt am Gerät und gilt für beide Ansichten', () => {
    localStorage.setItem(PLANS_LEVEL_KEY, '2');
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.level()).toBe(2);
    expect(el.querySelector('.level-now')!.textContent).toContain('plans.level.value.4');
    expect(el.querySelectorAll('app-plan-rule').length).toBe(3);
    fixture.componentInstance.setLevel(0);
    fixture.detectChanges();
    expect(localStorage.getItem(PLANS_LEVEL_KEY)).toBe('0');
    expect(el.querySelector('.level-now')!.textContent).toContain('plans.level.value.2');
    expect(el.querySelector('.mdc-slider__value-indicator')).withContext('die Blase fasst keinen Text').toBeNull();
    expect(el.querySelectorAll('app-plan-rule').length).toBe(1);
  });

  it('festgehaltene Regeln des Kapitels stehen in „Meine Merkregeln“; ein Kapitelwechsel löst die angepinnten Bretter', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel', [{ id: 3, key: 'w|f8|Be7|o:Nc3|+', dismissed: false, updatedAt: '', rule: testChapter().rules[0] }])
      .flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('app-plan-saved-list app-plan-rule').length).toBe(1);
    expect(el.querySelectorAll('section.kind app-plan-rule').length).toBe(0);

    el.querySelector<HTMLButtonElement>('app-plan-rule-spots .tools > button')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('app-plan-spot-card button.pin')!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('app-plan-pin-tray .pin').length).toBe(1);
    fixture.componentInstance.open('?');
    chapterRequest('?').flush({ ...testChapter(), chapter: '?' });
    fixture.detectChanges();
    expect(el.querySelectorAll('app-plan-pin-tray .pin').length).toBe(0);
    expect(el.querySelectorAll('app-plan-saved-list app-plan-rule').length).toBe(0);
  });

  it('das Wort zur Reglerstellung steht mittig unter dem Regler, breit und am Handy', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const middle = (n: Element | Range) => { const r = n.getBoundingClientRect(); return r.left + r.width / 2; };
    for (const width of [1300, 390]) {
      el.style.width = `${width}px`;
      for (const level of [-2, 0, 2]) {
        fixture.componentInstance.setLevel(level);
        fixture.detectChanges();
        const word = document.createRange();
        word.selectNodeContents(el.querySelector('.level-now')!);
        expect(Math.abs(middle(word) - middle(el.querySelector('mat-slider')!))).withContext(`${width} px, Stufe ${level}`).toBeLessThanOrEqual(2);
      }
    }
  });

  it('d16: am Handy 16 px Seitenrand, nichts ragt hinaus', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    inFrame(fixture.nativeElement, 390, root => {
      root.style.display = 'block';
      root.ownerDocument.body.style.margin = '0';
      const field = root.querySelector('.chapter')!.getBoundingClientRect();
      expect(field.left).toBeCloseTo(16, 0);
      expect(field.right).toBeCloseTo(374, 0);
      expect(root.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    });
  });

  it('Handy 390 px: der Name des Repertoires hat wieder so viel Platz wie mit 8 px Seitenrand, der Pfeil steht an der Kante (d16)', async () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ ...CHAPTERS, repertoireName: 'Testrepertoire Martinović Kap. 1 (claude-dev)' });
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    inFrame(fixture.nativeElement, 390, root => {
      root.style.display = 'block';
      root.ownerDocument.body.style.margin = '0';
      const box = (sel: string) => root.querySelector(sel)!.getBoundingClientRect();
      expect(box('.title').width).toBeGreaterThanOrEqual(288);
      expect(box('.back mat-icon').left).toBeCloseTo(16, 0);
      expect(box('app-help-hint').right).toBeLessThanOrEqual(374.5);
    });
  });

  for (const lang of ['de', 'en', 'hr', 'hu']) it(`Handy 390 px, ${lang}: die Zählerzeile neben dem Knopf hat in jeder Ansicht höchstens zwei Zeilen (d16)`, async () => {
    for (const view of ['compare', 'rules']) {
      const fixture = create({ view });
      await useRealTranslations(lang);
      http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
      const c = testChapter();
      chapterRequest('Erfundenes Kapitel').flush({ ...c, hasVariations: true, lines: Array.from({ length: 122 }, (_, i) => c.lines[i % c.lines.length]) });
      fixture.detectChanges();
      http.match(r => r.url.endsWith('/plans/compare'));
      await document.fonts.load('13px Roboto');
      inFrame(fixture.nativeElement, 390, root => {
        root.style.display = 'block';
        root.ownerDocument.body.style.margin = '0';
        const facts = root.querySelector('.facts')!;
        const rows = new Set(Array.from(facts.children).map(n => Math.round(n.getBoundingClientRect().top)));
        const where = `${view}: ${facts.textContent!.replace(/\s+/g, ' ')} ${facts.getBoundingClientRect().width} px, ${Array.from(facts.children).map(n => n.getBoundingClientRect().width)}`;
        expect(rows.size).withContext(where).toBeLessThanOrEqual(2);
        expect(root.querySelector('.fold')!.getBoundingClientRect().right).withContext(where).toBeLessThanOrEqual(374.5);
        expect(root.querySelector('.fold')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(40);
      });
      TestBed.resetTestingModule();
    }
  });

  /** Sichtbare Abstände (Text bzw. Kasten, nicht Zeilenkasten) im Rahmen, mit der Kopfleiste davor wie in der App. */
  async function gaps(view: string, width: number, height: number, level = 0, hasVariations = false, open = false) {
    localStorage.setItem(PLANS_LEVEL_KEY, String(level));
    const fixture = create({ view });
    await useRealTranslations('de');
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ ...CHAPTERS, orphans: [{ chapter: 'Alt', rules: 2 }] });
    chapterRequest('Erfundenes Kapitel').flush({ ...testChapter(), hasVariations });
    fixture.componentInstance.toolsOpen.set(open);
    fixture.detectChanges();
    http.match(r => r.url.endsWith('/plans/compare'));
    await document.fonts.load('16px Roboto');
    await fixture.whenStable();
    fixture.detectChanges();
    return inFrame(fixture.nativeElement, width, root => {
      const doc = root.ownerDocument;
      const main = doc.createElement('main');
      doc.body.append(doc.createElement('app-navbar'), main);
      main.append(root);
      root.style.display = 'block';
      const text = (sel: string) => { const r = doc.createRange(); r.selectNodeContents(root.querySelector(sel)!); return r.getBoundingClientRect(); };
      const box = (sel: string) => root.querySelector(sel)!.getBoundingClientRect();
      const facts = text('.facts');
      const shown = (sel: string) => Array.from(root.querySelectorAll(sel)).filter(n => n.getClientRects().length > 0);
      const main_ = { compare: 'app-plan-compare-view .choose', rules: '.orphan', pieces: '.start-board', setups: 'app-plan-setups-view' }[view]!;
      const next = view === 'compare' ? text('app-plan-compare-view .choose mat-label') : box(main_);
      const fold = shown('.fold')[0];
      return {
        nameToChapter: text('.chapter mat-label').top - text('.sub').bottom,
        barToFacts: facts.top - box('.bar').bottom,
        factsToNext: next.top - facts.bottom,
        lead: box(main_).top - root.getBoundingClientRect().top,
        fold: fold ? { text: fold.textContent!.replace(/\s+/g, ' ').trim(), height: fold.getBoundingClientRect().height,
          right: fold.getBoundingClientRect().right, touchesNext: next.top < fold.getBoundingClientRect().bottom - 0.5 } : null,
        sliders: shown('mat-slider').length, boxes: shown('mat-checkbox.variations').length,
      };
    }, height);
  }

  it('Handy und niedriges Fenster: 8 px zwischen Name, Kapitelfeld, Zeile „3 Linien“ und dem Kasten darunter (d15)', async () => {
    for (const view of ['compare', 'rules']) for (const [w, h] of [[480, 640], [390, 640], [768, 700], [390, 844]]) {
      const g = await gaps(view, w, h);
      const where = `${view}, ${w} × ${h}: ${JSON.stringify(g)}`;
      expect(g.nameToChapter).withContext(where).toBeGreaterThanOrEqual(8);
      expect(g.factsToNext).withContext(where).toBeGreaterThanOrEqual(8);
      // Vorlauf samt Kopfleiste (48 px, am hohen Handy 56 px) höchstens 40 % der Höhe (DESIGN 4.6)
      if (view === 'compare' || h > 720) expect(g.lead + (h > 720 ? 56 : 48)).withContext(where).toBeLessThanOrEqual(0.4 * h);
      TestBed.resetTestingModule();
    }
  });

  // d15-rk-plaene-vorlauf-niedriges-fenster: vorher begann das Brett bei 480 × 640 erst bei rund 280 px.
  it('niedriges Fenster: Regler und Ankreuzfeld hinter dem Knopf, der Vorlauf bleibt in jeder Ansicht bei höchstens 40 %', async () => {
    for (const [view, level, variations, label] of [
      ['pieces', 0, false, 'Vorschläge: üblich'], ['pieces', 2, true, 'Vorschläge: alle, auch unsichere'],
      ['rules', 0, true, 'Vorschläge: üblich'], ['compare', 0, false, null], ['compare', 0, true, 'Nebenvarianten: aus'],
      ['setups', 0, true, 'Nebenvarianten: aus'],
    ] as const) {
      const g = await gaps(view, 480, 640, level, variations);
      const where = `${view}, Stufe ${level}, Nebenvarianten ${variations}: ${JSON.stringify(g)}`;
      expect(g.lead + 48).withContext(where).toBeLessThanOrEqual(256);
      expect(g.factsToNext).withContext(where).toBeGreaterThanOrEqual(8);
      expect([g.sliders, g.boxes]).withContext(where).toEqual([0, 0]);
      expect(g.fold?.text ?? null).withContext(where).toBe(label && `${label} expand_more`);
      if (g.fold) {
        expect(g.fold.height).withContext(where).toBeGreaterThanOrEqual(40);
        expect(g.fold.right).withContext(where).toBeLessThanOrEqual(480);
        expect(g.fold.touchesNext).withContext(where).toBeFalse();
      }
      TestBed.resetTestingModule();
    }
  });

  it('Handy 390 × 844 mit Nebenvarianten: Vorlauf höchstens 40 %, Regler und Ankreuzfeld hinter dem Knopf (d16)', async () => {
    for (const view of ['pieces', 'rules', 'setups', 'compare']) {
      const g = await gaps(view, 390, 844, 0, true);
      const where = `${view}: ${JSON.stringify(g)}`;
      expect(g.lead + 56).withContext(where).toBeLessThanOrEqual(0.4 * 844);
      expect(g.nameToChapter).withContext(where).toBeGreaterThanOrEqual(8);
      expect(g.factsToNext).withContext(where).toBeGreaterThanOrEqual(8);
      expect([g.sliders, g.boxes]).withContext(where).toEqual([0, 0]);
      expect(g.fold).withContext(where).not.toBeNull();
      expect(g.fold!.right).withContext(where).toBeLessThanOrEqual(390);
      expect(g.fold!.touchesNext).withContext(where).toBeFalse();
      TestBed.resetTestingModule();
    }
  });

  it('Zählerzeile neben dem Knopf: der gemeinsame Anfang kürzt sich innen, der Trennpunkt davor bleibt (d16)', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    inFrame(fixture.nativeElement, 480, root => {
      root.style.display = 'block';
      const style = (e: Element) => root.ownerDocument.defaultView!.getComputedStyle(e);
      const after = root.querySelector('.facts .after')!;
      expect(style(after).overflow).toBe('hidden');
      expect(style(after).textOverflow).toBe('ellipsis');
      const children = Array.from(root.querySelectorAll('.facts.rh-dots > *'));
      expect(children.map(c => style(c).overflow)).toEqual(children.map(() => 'visible'));
      expect(after.parentElement!.parentElement!.classList).toContain('rh-dots');
    }, 640);
  });

  it('Handy und niedriges Fenster aufgeklappt: Regler und Ankreuzfeld je einmal; sonst stehen sie ohne Knopf in der Leiste', async () => {
    for (const [w, h] of [[480, 640], [390, 844]]) {
      const low = await gaps('pieces', w, h, 0, true, true);
      expect([low.sliders, low.boxes, low.fold?.text]).withContext(`${w} × ${h}`).toEqual([1, 1, 'Vorschläge: üblich expand_less']);
      TestBed.resetTestingModule();
    }
    for (const [w, h] of [[768, 1024], [1300, 900]]) for (const open of [false, true]) {
      const g = await gaps('pieces', w, h, 0, true, open);
      expect([g.sliders, g.boxes, g.fold]).withContext(`${w} × ${h}`).toEqual([1, 1, null]);
      TestBed.resetTestingModule();
    }
  });

  it('Aufklappknopf: aria-expanded und aria-controls, zeigt die Reglerstellung, bleibt beim Neuladen bedienbar', () => {
    const fixture = create({ view: 'rules' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush({ ...testChapter(), hasVariations: true });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const fold = el.querySelector<HTMLButtonElement>('button.fold')!;
    expect([fold.getAttribute('aria-expanded'), fold.getAttribute('aria-controls')]).toEqual(['false', null]);
    expect(fold.textContent).toContain('plans.level.value.2');
    fold.click();
    fixture.detectChanges();
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('#' + fold.getAttribute('aria-controls'))!.querySelector('mat-slider')).not.toBeNull();
    fixture.componentInstance.setLevel(1);
    fixture.detectChanges();
    expect(fold.textContent).toContain('plans.level.value.3');
    query.next(convertToParamMap({ view: 'rules', vars: '1' }));
    fixture.detectChanges();
    expect(el.querySelector('#plans-tools')!.closest('[inert]')).withContext('Fokus bliebe sonst nicht').toBeNull();
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
  });

  it('ein Kapitel ohne Namen heißt wie auf der Repertoire-Seite', async () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ ...CHAPTERS, chapters: [CHAPTERS.chapters[1]] });
    chapterRequest('?').flush({ ...testChapter(), chapter: '?' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.chapter mat-select').textContent).toContain('repertoire.lines.noChapter');
  });

  it('Nebenvarianten: der Schalter steht nur, wenn es welche gibt, und lädt Kapitel und Regeln neu', () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush({ ...testChapter(), hasVariations: true });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('mat-checkbox.variations')).not.toBeNull();
    query.next(convertToParamMap({ vars: '1' }));
    const again = testChapter();
    again.lines[2].variation = true;
    http.expectOne(r => r.url === '/api/repertoires/7/plans/rules' && r.params.get('variations') === 'true').flush([]);
    http.expectOne(r => r.url === '/api/repertoires/7/plans' && r.params.get('variations') === 'true').flush(again);
    fixture.detectChanges();
    expect(fixture.componentInstance.variationCount()).toBe(1);
    expect(el.querySelector('mat-checkbox.variations')).toBeNull();
  });

  it('Ansichten „Aufbau“ und „Züge vergleichen“ aus der Adresse, ohne Regler', () => {
    const fixture = create({ view: 'setups' });
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-plan-setups-view')).not.toBeNull();
    expect(el.querySelector('mat-slider')).toBeNull();
    query.next(convertToParamMap({ view: 'compare', moves: 'Be7,Nf6' }));
    fixture.detectChanges();
    const req = http.expectOne(r => r.url === '/api/repertoires/7/plans/compare');
    expect(req.request.params.getAll('moves')).toEqual(['Be7', 'Nf6']);
    req.flush({ columns: [], rows: [] });
  });

  it('Regler: ein unlesbarer gespeicherter Wert gilt als Vorgabe', () => {
    localStorage.setItem(PLANS_LEVEL_KEY, '7');
    const c = create().componentInstance;
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ repertoireName: 'R', chapters: [] });
    expect(c.level()).toBe(0);
    expect(c.levelText(-2)).toBe('plans.level.value.0');
  });

  it('lädt die Kapitel und öffnet das erste', () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.sub')?.textContent).toBe('Erfundenes Repertoire');
    expect(el.querySelector('app-plan-piece-view')).not.toBeNull();
    expect(fixture.componentInstance.common()).toBe('1.d4 d5 2.c4 e6');
    expect(el.querySelector('a.back')?.getAttribute('href')).toBe('/repertoires/7');
  });

  it('öffnet das Kapitel aus der Adresse', () => {
    const c = create({ chapter: '?' }).componentInstance;
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('?').flush({ ...testChapter(), chapter: '?' });
    expect(c.chapter()?.chapter).toBe('?');
  });

  it('zeigt den Platzhalter „?“ eines Kapitels nie', () => {
    const c = create().componentInstance;
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ repertoireName: 'R', chapters: [] });
    expect(c.chapterLabel({ name: '?' })).toBeNull();
    expect(c.chapterLabel({ name: '' })).toBeNull();
    expect(c.chapterLabel({ name: 'Erfundenes Kapitel' })).toBe('Erfundenes Kapitel');
  });

  it('ein Repertoire ohne Kapitel sagt das, statt leer zu bleiben', () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ repertoireName: 'R', chapters: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.empty-state')?.textContent).toContain('plans.empty');
  });

  it('beim schnellen Umschalten zählt nur die jüngste Antwort', () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    const first = chapterRequest('Erfundenes Kapitel');
    fixture.componentInstance.open('?');
    const second = chapterRequest('?');
    second.flush({ ...testChapter(), chapter: '?' });
    first.flush(testChapter());
    expect(fixture.componentInstance.chapter()?.chapter).toBe('?');
    expect(fixture.componentInstance.chapterLoading()).toBeFalse();
  });

  it('Fehler beim Laden: Meldung mit „Wiederholen“, das dasselbe Kapitel noch einmal holt', () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush({ message: 'x' }, { status: 500, statusText: 'x' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-load-error')).not.toBeNull();
    fixture.componentInstance.retryChapter();
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-load-error')).toBeNull();
  });

  it('ein anderes Kapitel: der alte Inhalt ist sofort weg; Nebenvarianten: er bleibt stehen, aber gesperrt', () => {
    const fixture = create({ view: 'rules' });
    const el: HTMLElement = fixture.nativeElement;
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    query.next(convertToParamMap({ view: 'rules', vars: '1' }));
    fixture.detectChanges();
    expect(el.querySelector('app-plan-rules-view')!.closest('[inert]')).not.toBeNull();
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    expect(el.querySelector('app-plan-rules-view')!.closest('[inert]')).toBeNull();

    fixture.componentInstance.open('?');
    fixture.detectChanges();
    expect(el.querySelector('app-plan-rules-view')).toBeNull();
    chapterRequest('?').flush({ ...testChapter(), chapter: '?' });
  });

  it('festgehaltene Regeln nicht ladbar: Meldung mit „Wiederholen“, bis dahin sind die Knöpfe gesperrt', () => {
    const fixture = create({ view: 'rules' });
    const el: HTMLElement = fixture.nativeElement;
    const rules = () => http.expectOne(r => r.url === '/api/repertoires/7/plans/rules');
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    rules().flush({}, { status: 500, statusText: 'x' });
    http.expectOne(r => r.url === '/api/repertoires/7/plans').flush(testChapter());
    fixture.detectChanges();
    expect(el.querySelector<HTMLButtonElement>('button.keep')!.disabled).toBeTrue();
    expect(el.querySelector('app-load-error')!.textContent).toContain('plans.saved.loadFailed');
    el.querySelector<HTMLButtonElement>('app-load-error button.retry')!.click();
    rules().flush([]);
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector<HTMLButtonElement>('button.keep')!.disabled).toBeFalse();
  });

  it('„Eigene Merkregel“: der Text übersteht den Ansichtswechsel, in einem anderen Kapitel steht er nicht', async () => {
    const fixture = create({ view: 'rules' });
    const el: HTMLElement = fixture.nativeElement;
    const show = (view: string) => { query.next(convertToParamMap({ view })); fixture.detectChanges(); };
    const field = () => el.querySelector<HTMLInputElement>('app-plan-own-rule input[name=text]');
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('button.add')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    field()!.value = 'Halber Satz';
    field()!.dispatchEvent(new Event('input'));
    show('pieces');
    expect(field()).toBeNull();
    show('rules');
    await fixture.whenStable();
    expect(field()!.value).toBe('Halber Satz');
    fixture.componentInstance.open('?');
    chapterRequest('?').flush({ ...testChapter(), chapter: '?' });
    fixture.detectChanges();
    expect(field()).toBeNull();
    fixture.componentInstance.open('Erfundenes Kapitel');
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    await fixture.whenStable();
    expect(field()!.value).toBe('Halber Satz');
  });

  it('Zugvergleich: Nebenvarianten umschalten fragt genau einmal neu, wenn das Kapitel da ist', () => {
    const fixture = create({ view: 'compare' });
    const compare = () => http.match(r => r.url === '/api/repertoires/7/plans/compare');
    http.expectOne('/api/repertoires/7/plans/chapters').flush(CHAPTERS);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    expect(compare().length).toBe(1);
    query.next(convertToParamMap({ view: 'compare', vars: '1' }));
    fixture.detectChanges();
    expect(compare().length).toBe(0);
    chapterRequest('Erfundenes Kapitel').flush(testChapter());
    fixture.detectChanges();
    const again = compare();
    expect(again.map(r => r.request.params.get('variations'))).toEqual(['true']);
  });

  it('Fehler bei der Kapitelliste: Meldung, erneut laden holt sie wieder', () => {
    const fixture = create();
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ message: 'x' }, { status: 404, statusText: 'x' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-load-error')).not.toBeNull();
    fixture.componentInstance.loadChapters();
    http.expectOne('/api/repertoires/7/plans/chapters').flush({ repertoireName: 'R', chapters: [] });
  });
});
