import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { parseColor, setDarkTheme, textContrast } from '../../../testing/contrast';
import { renderAfterHttpInterceptor } from '../../../core/render-after-http.interceptor';
import {
  AdminDiagramReportsComponent, EbookDiagramReportRow, EbookMissedDiagramRow, positionKey,
} from './admin-diagram-reports.component';

/** OnPush-Host wie die Admin-Seite: gezeichnet wird nach der HTTP-Antwort nur über den Scheduler (Angular-22-Falle). */
@Component({ selector: 'app-h-diag', standalone: true, imports: [AdminDiagramReportsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-diagram-reports />' })
class Host {}

const report = (id: number, ebookId: number, title: string, note: string | null): EbookDiagramReportRow => ({
  id, ebookId, ebookTitle: title, diagramId: 100 + id, diagramExists: true, page: 12, fen: '8/8/8/8/8/8/8/K6k w - - 0 1',
  note, username: 'leser', fontFamily: 'opus', createdAt: '2026-11-09T10:00:00Z',
});
const missed = (id: number, ebookId: number, title: string, note: string | null, source: string | null): EbookMissedDiagramRow => ({
  id, ebookId, ebookTitle: title, page: 34, x: 0.1, y: 0.2, epubRef: null, epubChapter: null, isDiagram: true, note, source,
  userId: 1, username: 'claude-dev', createdAt: '2026-11-09T11:00:00Z',
});

describe('AdminDiagramReportsComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<Host>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        provideHttpClient(withInterceptors([renderAfterHttpInterceptor])), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Host);
    fixture.autoDetectChanges();
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  const correctionsUrl = (r: { url: string }) => r.url === '/api/admin/ebooks/diagram-corrections';
  const flushCorrections = (items: { ebookId: number; ebookTitle: string }[] = []) =>
    http.expectOne(correctionsUrl).flush({ items, total: items.length, open: items.length, page: 1, pageSize: 10 });

  async function answer(reports: EbookDiagramReportRow[], rows: EbookMissedDiagramRow[]): Promise<HTMLElement> {
    flushCorrections();
    http.expectOne('/api/admin/ebooks/diagram-reports').flush(reports);
    http.expectOne('/api/admin/ebooks/missed-diagrams').flush(rows);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('loads both lists and shows note, source and a reader link to the page', async () => {
    const el = await answer(
      [report(1, 7, 'Silman', 'Dame auf d1 fehlt')],
      [missed(2, 8, 'Nunn', 'oben links, grauer Rahmen', 'review-2026-11'), missed(3, 7, 'Silman', null, null)]);

    expect(el.querySelectorAll('table.reports tbody tr').length).toBe(1);
    expect(el.querySelectorAll('table.missed tbody tr').length).toBe(2);
    expect(el.textContent).toContain('Dame auf d1 fehlt');
    expect(el.textContent).toContain('oben links, grauer Rahmen');
    expect(el.textContent).toContain('review-2026-11');
    const link = el.querySelector('table.missed tbody tr a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/ebooks/8?page=34');
  });

  it('filters all lists by book', async () => {
    await answer([report(1, 7, 'Silman', null)], [missed(2, 8, 'Nunn', null, null), missed(3, 7, 'Silman', null, null)]);
    const cmp = fixture.debugElement.children[0].componentInstance as AdminDiagramReportsComponent;
    expect(cmp.books().map(b => b.title)).toEqual(['Nunn', 'Silman']);

    cmp.bookId.set(8);
    await fixture.whenStable();
    const req = http.expectOne(correctionsUrl);   // die Korrekturen filtert der Server
    expect(req.request.params.get('ebookId')).toBe('8');
    req.flush({ items: [], total: 0, open: 0, page: 1, pageSize: 10 });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('table.reports tbody tr').length).toBe(0);
    expect(el.querySelectorAll('table.missed tbody tr').length).toBe(1);
  });

  it('puts the „diagram gone“ note under the book title, not into the position cell (d12)', async () => {
    const el = await answer([{ ...report(1, 7, 'Silman', null), diagramExists: false }], []);
    const row = el.querySelector('table.reports tbody tr') as HTMLElement;
    expect(row.querySelector('td.book .gone-note')).not.toBeNull();
    expect(row.querySelector('td.position .gone-note')).toBeNull();
  });

  it('d13: both tables scroll with the hint, the reported position is a board (side to move, copy button), never raw FEN', async () => {
    const el = await answer([report(1, 7, 'Silman', null)], [missed(2, 8, 'Nunn', null, null)]);
    expect(el.querySelectorAll('.scroll.rh-scroll-hint-x > table.tbl').length).toBe(2);
    expect(getComputedStyle(el.querySelector('table.reports td.book')!).position).toBe('sticky');
    expect(getComputedStyle(el.querySelector('table.missed td.book')!).position).toBe('sticky');
    const cell = el.querySelector('table.reports td.position') as HTMLElement;
    expect(cell.querySelector('app-chess-board, .board-ph')).not.toBeNull();
    expect(cell.querySelector('figcaption')!.textContent).toContain('common.whiteToMove');
    expect(cell.querySelector('figcaption button')).not.toBeNull();
    expect(cell.textContent).not.toContain('8/8/8/8');
    expect(el.querySelector('p.intro app-help-hint')).not.toBeNull();
  });

  it('d15: a gone row fades only the board; text, note and copy button stay readable, the sticky cell stays opaque', async () => {
    const el = await answer([{ ...report(1, 7, 'Silman', null), diagramExists: false }], []);
    const row = el.querySelector('table.reports tbody tr')!;
    expect(getComputedStyle(row.querySelector('td.book')!).opacity).toBe('1');
    // d14: der Buchlink ist der Weg ins Buch — volle Deckkraft, Akzentfarbe; nur der Hinweis darunter ist gedämpft.
    const link = row.querySelector('td.book a')!;
    expect(getComputedStyle(link).opacity).toBe('1');
    const probe = document.createElement('span');
    probe.style.color = 'var(--rh-accent)';
    el.appendChild(probe);
    expect(getComputedStyle(link).color).toBe(getComputedStyle(probe).color);
    for (const sel of ['td.book .gone-note', 'td.position', 'figure', 'figcaption', 'figcaption .cap', 'figcaption button']) {
      expect(getComputedStyle(row.querySelector(sel)!).opacity).withContext(sel).toBe('1');
    }
    expect(getComputedStyle(row.querySelector('td.position :is(app-chess-board, .board-ph)')!).opacity).toBe('0.6');
    expect(parseColor(getComputedStyle(row.querySelector('td.book')!).backgroundColor)[3]).toBe(1);
    const was = setDarkTheme(false);
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const sel of ['.gone-note', 'figcaption .cap span']) {
          expect(textContrast(row.querySelector(sel)!)).withContext(`${sel} ${dark ? 'dunkel' : 'hell'}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally {
      setDarkTheme(was);
    }
  });

  it('d15: the note column is there only when a shown row has a note', async () => {
    const el = await answer([report(1, 7, 'Silman', null), report(2, 8, 'Nunn', 'Dame fehlt')], [missed(3, 7, 'Silman', null, null)]);
    const head = (t: string) => el.querySelectorAll(`table.${t} thead th`).length;
    const rowCells = (t: string) => [...el.querySelectorAll(`table.${t} tbody tr`)].map(r => r.querySelectorAll('td').length);
    expect([head('reports'), rowCells('reports')]).toEqual([6, [6, 6]]);
    expect([head('missed'), rowCells('missed')]).toEqual([6, [6]]);
    (fixture.debugElement.children[0].componentInstance as AdminDiagramReportsComponent).bookId.set(7);
    await fixture.whenStable();
    flushCorrections();
    expect([head('reports'), rowCells('reports')]).toEqual([5, [5]]);
  });

  it('d14: the book filter shows „all books“ while nothing is chosen', async () => {
    const el = await answer([report(1, 7, 'Silman', null)], []);
    expect(el.querySelector('.book-filter .mat-mdc-select-value')!.textContent).toContain('admin.diagrams.allBooks');
  });

  it('d14: the copy button sits right of the side to move, at the same place for White and Black', async () => {
    TestBed.inject(TranslateService).setTranslation('en', { common: { whiteToMove: 'Weiß am Zug', blackToMove: 'Schwarz am Zug' } });
    const el = await answer([report(1, 7, 'Silman', null), { ...report(2, 7, 'Silman', null), fen: '8/8/8/8/8/8/8/K6k b - - 0 1' }], []);
    const caps = Array.from(el.querySelectorAll('table.reports .cap'));
    expect(caps.map(c => c.querySelector('span')!.textContent)).toEqual(['Weiß am Zug', 'Schwarz am Zug']);
    const btn = caps.map(c => c.querySelector('button')!.getBoundingClientRect());
    expect(Math.abs(btn[0].left - btn[1].left)).toBeLessThanOrEqual(1);
    for (const c of caps) {
      const mid = (r: DOMRect) => r.top + r.height / 2;
      expect(Math.abs(mid(c.querySelector('span')!.getBoundingClientRect()) - mid(c.querySelector('button')!.getBoundingClientRect()))).toBeLessThanOrEqual(1);
    }
  });

  it('shows the load error instead of an empty state when a list fails', async () => {
    flushCorrections();
    http.expectOne('/api/admin/ebooks/diagram-reports').flush([]);
    http.expectOne('/api/admin/ebooks/missed-diagrams').flush('x', { status: 500, statusText: 'err' });
    await new Promise(r => setTimeout(r));
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-load-error')).not.toBeNull();
  });

});

describe('positionKey', () => {
  it('names the position on a 3×3 grid', () => {
    expect(positionKey(0.1, 0.1)).toBe('tl');
    expect(positionKey(0.5, 0.5)).toBe('mc');
    expect(positionKey(0.9, 0.95)).toBe('br');
    expect(positionKey(0.5, 0.05)).toBe('tc');
  });
});
