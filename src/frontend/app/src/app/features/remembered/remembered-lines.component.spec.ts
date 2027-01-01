import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { RememberedLinesComponent } from './remembered-lines.component';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AuthService } from '../../core/auth.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('RememberedLinesComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [RememberedLinesComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RememberedLinesComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

describe('RememberedLinesComponent Analyse-Info', () => {
  it('zeigt Status, Tiefe und Bewertung des Auftrags an der Karte und bietet sonst „Im Hintergrund analysieren"', async () => {
    await TestBed.configureTestingModule({
      imports: [RememberedLinesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: AuthService, useValue: { isLoggedIn: true } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(RememberedLinesComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(r => r.url.startsWith('/api/extension/remembered-lines')).flush([
      { id: 1, fen: START, courseId: null, courseName: 'Kritisch', sourceUrl: '/analysis/jobs', createdAt: '2026-08-26T10:00:00Z',
        analysis: { jobId: 5, status: 'paused', reachedDepth: 27, targetDepth: 40, multiPv: 3, evalText: '-0.45', updatedAt: '2026-08-26T10:05:00Z' } },
      { id: 2, fen: START, courseId: '99', courseName: 'Kurs', sourceUrl: 'https://www.chessable.com/x', createdAt: '2026-08-26T09:00:00Z', analysis: null },
    ]);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('analysisJobs.status.paused');
    expect(text).toContain('-0.45');
    document.documentElement.classList.add('eink');
    document.body.appendChild(fixture.nativeElement);
    try { expect(getComputedStyle(fixture.nativeElement.querySelector('.status')).borderTopWidth).toBe('1px'); }
    finally { fixture.nativeElement.remove(); document.documentElement.classList.remove('eink'); }
    expect(fixture.nativeElement.querySelectorAll('button.analysis').length).toBe(1);
    // Nur die Karte OHNE Auftrag bekommt den Uhr-Knopf
    const clocks = Array.from(fixture.nativeElement.querySelectorAll('mat-icon')).filter((m: any) => m.textContent.trim() === 'schedule');
    expect(clocks.length).toBe(1);
    expect(fixture.componentInstance.labelOf(fixture.componentInstance.items[0])).toBe('Kritisch');
    expect(fixture.componentInstance.labelOf({ ...fixture.componentInstance.items[0], courseName: null })).toBe('remembered.analysisOrigin');
    // 2026-11-29: „Analysieren“ nennt dem Analysebrett den Kurs, aus dem die Stellung gemerkt wurde
    const href = (fixture.nativeElement.querySelectorAll('.actions a')[1] as HTMLElement).getAttribute('href')!;
    expect(new URL(href, 'https://x.test').searchParams.get('title')).toBe('Kurs');
    expect(fixture.componentInstance.analysisParams({ ...fixture.componentInstance.items[1], courseName: null })).toEqual({ fen: START, title: '99' });
  });
});

describe('RememberedLinesComponent Mehrfachauswahl', () => {
  it('bietet Checkboxen nur ohne Auftrag, „alle" wählt genau diese, Auswahl räumt sich nach dem Laden auf', async () => {
    await TestBed.configureTestingModule({
      imports: [RememberedLinesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: AuthService, useValue: { isLoggedIn: true } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(RememberedLinesComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const item = (id: number, analysis: any = null) => ({ id, fen: START, courseId: null, courseName: null, sourceUrl: null, createdAt: '2026-08-26T10:00:00Z', analysis });
    http.expectOne(r => r.url.startsWith('/api/extension/remembered-lines')).flush([
      item(1), item(2), item(3, { jobId: 9, status: 'done', reachedDepth: 30, targetDepth: 30, multiPv: 1, evalText: '+0.10', updatedAt: '' }),
    ]);
    fixture.detectChanges();
    const c = fixture.componentInstance;

    expect(c.selectable.map(p => p.id)).toEqual([1, 2]);
    expect(fixture.nativeElement.querySelectorAll('mat-checkbox.pick').length).toBe(2);
    expect(fixture.nativeElement.querySelector('mat-checkbox.pick input').getAttribute('aria-label')).toBe('remembered.selectForAnalysis');
    c.toggleAll(true);
    expect([...c.selected].sort()).toEqual([1, 2]);
    expect(c.allSelected).toBeTrue();
    c.toggleOne(c.items[1], false);
    expect(c.allSelected).toBeFalse();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('remembered.selectedCount');

    // Nach dem Neuladen hat Stellung 1 einen Auftrag → fällt aus der Auswahl
    c.load();
    http.expectOne(r => r.url.startsWith('/api/extension/remembered-lines')).flush([
      item(1, { jobId: 10, status: 'queued', reachedDepth: 0, targetDepth: 30, multiPv: 3, evalText: null, updatedAt: '' }), item(2),
    ]);
    expect(c.selected.size).toBe(0);
  });
});

/** Loeschen fragt ueber den Material-Dialog (ConfirmService) statt window.confirm (Codereview W5 F4-013). */
describe('RememberedLinesComponent Loeschen', () => {
  it('fragt ueber den ConfirmService — abgelehnt kein DELETE, bestaetigt geloescht', async () => {
    await TestBed.configureTestingModule({
      imports: [RememberedLinesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: AuthService, useValue: { isLoggedIn: true } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(RememberedLinesComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const item = (id: number) => ({ id, fen: START, courseId: null, courseName: null, sourceUrl: null, createdAt: '2026-08-26T10:00:00Z', analysis: null });
    http.expectOne(r => r.url.startsWith('/api/extension/remembered-lines')).flush([item(1), item(2)]);
    const c = fixture.componentInstance;
    const native = spyOn(window, 'confirm').and.returnValue(true);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));

    c.remove(c.items[0]);
    expect(ask).toHaveBeenCalledWith('remembered.deleteConfirm');
    http.expectNone(r => r.method === 'DELETE');
    expect(c.items.length).toBe(2);

    ask.and.returnValue(of(true));
    c.remove(c.items[0]);
    http.expectOne({ method: 'DELETE', url: '/api/extension/remembered-lines/1' }).flush(null);
    expect(c.items.map(p => p.id)).toEqual([2]);
    expect(native).not.toHaveBeenCalled();
  });
});

/** UI-Sweep z1 (z1-rk-remembered-leer): der Leerzustand führt zur Einrichtung der Erweiterung. */
describe('RememberedLinesComponent Leerzustand', () => {
  it('bietet „RepCheck einrichten“ mit Sprung in den Hilfe-Abschnitt', async () => {
    await TestBed.configureTestingModule({
      imports: [RememberedLinesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: AuthService, useValue: { isLoggedIn: true } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(RememberedLinesComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.startsWith('/api/extension/remembered-lines')).flush([]);
    fixture.detectChanges();
    const link = fixture.nativeElement.querySelector('.empty-state a.setup-repcheck') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('/help#extension');
    expect(link.textContent).toContain('remembered.setupRepCheck');
    // UI-Sweep z2 (z2-rk-remembered-knopf-breit): kompakt und mittig, nicht über die ganze Kartenbreite.
    document.body.appendChild(fixture.nativeElement);
    const card = fixture.nativeElement.querySelector('.empty-state') as HTMLElement;
    expect(getComputedStyle(link).alignSelf).toBe('center');
    expect(link.getBoundingClientRect().width).toBeLessThan(card.getBoundingClientRect().width - 40);
    fixture.nativeElement.remove();
  });
});

/** Design-Durchsicht d15 (d15-rk-gemerkte-*). */
describe('RememberedLinesComponent Karte (d15)', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [RememberedLinesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: AuthService, useValue: { isLoggedIn: true } }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { reconstruct: { sideWhite: 'White', sideBlack: 'Black', posToMove: '{{side}} to move · move {{move}}' },
      remembered: { analyze: 'Analysieren' } });
    translate.use('en');
    const fixture = TestBed.createComponent(RememberedLinesComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.cssText = 'display: block; width: 272px';   // Karte 240 px
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.startsWith('/api/extension/remembered-lines')).flush([
      { id: 1, fen: START.replace(' w ', ' b ').replace(/1$/, '5'), courseId: null, courseName: 'Kurs', sourceUrl: null, createdAt: '2026-08-26T10:11:12Z', analysis: null },
    ]);
    fixture.detectChanges();
    return { fixture, el };
  }

  it('„Analysieren“ behält seine Breite, nichts überlappt und nichts ragt aus der Karte', () => {
    const { el } = render();
    const link = el.querySelector('.actions a') as HTMLElement;
    expect(link.scrollWidth).toBeLessThanOrEqual(link.clientWidth + 1);   // Rundung halber Pixel
    const card = el.querySelector('.item')!.getBoundingClientRect();
    expect(card.width).toBeCloseTo(240, 0);
    const boxes = Array.from(el.querySelectorAll('.actions > a, .actions button')).map(b => b.getBoundingClientRect());
    expect(boxes.length).toBe(5);
    boxes.forEach((a, i) => {
      expect(a.left).toBeGreaterThanOrEqual(card.left);
      expect(a.right).toBeLessThanOrEqual(card.right);
      for (const b of boxes.slice(i + 1)) {
        expect(a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5).toBeTrue();
      }
    });
  });

  it('die Symbole brechen nur gemeinsam um, nie eines allein', () => {
    const { el } = render();
    for (const width of [240, 255, 272, 300, 340, 420]) {
      el.style.width = `${width + 32}px`;
      const card = el.querySelector('.item')!.getBoundingClientRect();
      const icons = Array.from(el.querySelectorAll('.actions button')).map(b => b.getBoundingClientRect());
      expect(icons.length).toBe(4);
      expect(new Set(icons.map(r => Math.round(r.top))).size).withContext(`${width} px`).toBe(1);
      expect(icons[3].right).toBeLessThanOrEqual(card.right);
      const link = el.querySelector('.actions a') as HTMLElement;
      expect(link.scrollWidth).toBeLessThanOrEqual(link.clientWidth + 1);
    }
  });

  it('d16: Löschen nur im ⋮-Menü (letzter Eintrag), die FEN kopiert genau ein Knopf', () => {
    const { fixture, el } = render();
    const icons = () => Array.from(el.querySelectorAll('.item button mat-icon')).map(i => i.textContent!.trim());
    expect(icons()).not.toContain('delete');
    expect(icons().filter(i => i === 'content_copy').length).toBe(1);
    const remove = spyOn(fixture.componentInstance, 'remove');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.icon-acts button')).at(-1)!.click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]'));
    expect(items.at(-1)!.classList).toContain('delete-item');
    items.at(-1)!.click();
    expect(remove).toHaveBeenCalledOnceWith(fixture.componentInstance.items[0]);
  });

  it('d16: die Titelzeile ist mit Häkchen so hoch wie ohne', () => {
    const { el } = render();
    const row = el.querySelector('.title-row') as HTMLElement;
    const height = row.getBoundingClientRect().height;
    (row.querySelector('.pick') as HTMLElement).style.display = 'none';
    expect(row.getBoundingClientRect().height).toBeCloseTo(height, 0);
  });

  it('das Auswahl-Häkchen liegt neben dem Titel, nicht auf dem Brett', () => {
    const { el } = render();
    const pick = el.querySelector('.title-row mat-checkbox.pick')!.getBoundingClientRect();
    expect(pick.top).toBeGreaterThanOrEqual(el.querySelector('app-chess-board')!.getBoundingClientRect().bottom);
  });

  it('Zugrecht statt roher FEN, Zeitpunkt ohne Sekunden, FEN kopieren bleibt', () => {
    const { el } = render();
    expect(el.querySelector('.to-move')!.textContent).toBe('Black to move · move 5');
    expect(el.textContent).not.toContain('rnbqkbnr/');
    expect(el.querySelector('.date')!.textContent).toMatch(/\d+:\d\d/);
    expect(el.querySelector('.date')!.textContent).not.toMatch(/\d+:\d\d:\d\d/);
    expect(el.querySelector('[aria-label="remembered.copyFen"]')).not.toBeNull();
  });

  it('der Hauptknopf der Auswahlleiste heißt wie die Einzelaktion „Im Hintergrund analysieren“', () => {
    const { fixture, el } = render();
    (el.querySelector('mat-checkbox.pick input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.select-bar .mat-mdc-unelevated-button')!.textContent).toContain('analysis.queueBackground');
  });
});
