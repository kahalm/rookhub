import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { renderAfterHttpInterceptor } from '../../../core/render-after-http.interceptor';
import { setDarkTheme, textContrast } from '../../../testing/contrast';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { AdminDiagramCorrectionsComponent, EbookDiagramCorrectionRow } from './admin-diagram-corrections.component';

/** OnPush-Host wie der Admin-Tab (Angular-22-Falle). */
@Component({ selector: 'app-h-corr', standalone: true, imports: [AdminDiagramCorrectionsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-diagram-corrections [bookId]="book()" />' })
class Host { readonly book = signal<number | null>(null); }

const URL = '/api/admin/ebooks/diagram-corrections';
const row = (id: number, over: Partial<EbookDiagramCorrectionRow> = {}): EbookDiagramCorrectionRow => ({
  id, ebookId: 7, ebookTitle: 'Silman', diagramId: 100 + id, diagramExists: true, page: 12,
  oldFen: '8/8/8/8/8/8/8/K6k w - - 0 1', newFen: '4k3/8/8/8/8/8/8/4K3 b - - 0 1', oldSideKnown: false, username: 'leser', reason: null,
  createdAt: '2026-12-13T10:00:00Z', reviewedAt: null, reviewedBy: null, revertedAt: null, canRevert: true, ...over,
});

describe('AdminDiagramCorrectionsComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<Host>;
  let el: HTMLElement;
  let confirm: jasmine.SpyObj<ConfirmService>;
  let snack: jasmine.SpyObj<SnackbarService>;

  beforeEach(async () => {
    confirm = jasmine.createSpyObj<ConfirmService>('ConfirmService', ['ask']);
    snack = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['success', 'warn', 'copy']);
    await TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        provideHttpClient(withInterceptors([renderAfterHttpInterceptor])), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ConfirmService, useValue: confirm }, { provide: SnackbarService, useValue: snack },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Host);
    fixture.autoDetectChanges();
    el = fixture.nativeElement;
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  const list = (): TestRequest => http.expectOne(r => r.method === 'GET' && r.url === URL);
  const settle = async () => { await new Promise(r => setTimeout(r)); await fixture.whenStable(); };

  async function answer(items: EbookDiagramCorrectionRow[], total = items.length): Promise<TestRequest> {
    const req = list();
    req.flush({ items, total, open: total, page: 1, pageSize: 10 });
    await settle();
    return req;
  }

  it('asks for the open ones first and shows who, when, both positions and a link to the diagram', async () => {
    const req = await answer([row(1)]);
    expect(req.request.params.get('status')).toBe('open');
    expect(req.request.params.get('page')).toBe('1');
    expect(el.querySelector('.who')!.textContent).toContain('leser');
    expect(el.querySelectorAll('.row app-chess-board').length).toBe(2);
    expect(el.querySelector('a.book')!.getAttribute('href')).toBe('/ebooks/7?page=12&diagram=101');
    expect(el.textContent).toContain('admin.diagrams.corrections.sideUnknown');
    expect(el.textContent).not.toContain('8/8/8/8');   // FEN nie roh
  });

  it('a reviewed row fades boards by opacity and texts by a readable colour, never the copy buttons or the book link', async () => {
    await answer([row(1, { reviewedAt: '2026-12-14T10:00:00Z', reviewedBy: 'admin' })]);
    const line = el.querySelector('.row.done')!;
    for (const target of [...line.querySelectorAll('figcaption button'), line.querySelector('a.book')!]) {
      for (let n: Element = target; n !== line.parentElement; n = n.parentElement!) {
        expect(getComputedStyle(n).opacity).withContext(`${n.tagName}.${n.className}`).toBe('1');
      }
    }
    expect(getComputedStyle(line.querySelector('app-chess-board')!).opacity).toBe('0.55');
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      try {
        for (const sel of ['figcaption .cap', '.info .mark']) {
          const text = line.querySelector(sel)!;
          expect(getComputedStyle(text).opacity).withContext(sel).toBe('1');
          expect(textContrast(text)).withContext(`${sel} dark=${dark}`).toBeGreaterThanOrEqual(4.5);
        }
      } finally { setDarkTheme(was); }
    }
  });

  it('„Before“ and „After“ share one height next to a longer caption, first line level with the copy icon', async () => {
    el.style.cssText = 'display: block; width: 360px';
    await answer([row(1)]);
    const top = (sel: string) => [...el.querySelectorAll(sel)].map(n => n.getBoundingClientRect().top);
    const caps = [...el.querySelectorAll('.cap')].map(n => n.getBoundingClientRect().height);
    expect(caps[0]).withContext('longer caption wraps').toBeGreaterThan(caps[1]);
    for (const sel of ['.cap strong', 'figcaption button']) {
      const [before, after] = top(sel);
      expect(Math.abs(before - after)).withContext(sel).toBeLessThanOrEqual(0.5);
    }
    const middle = (n: Element) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
    expect(Math.abs(middle(el.querySelector('.cap strong')!) - middle(el.querySelector('figcaption button')!))).toBeLessThanOrEqual(2);
  });

  it('„Reviewed“ saves and reloads the list', async () => {
    await answer([row(1)]);
    (el.querySelector('.review-btn') as HTMLButtonElement).click();
    const put = http.expectOne(`${URL}/1/reviewed`);
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ reviewed: true });
    put.flush({});
    await settle();
    await answer([]);
    expect(el.querySelector('.empty-state')!.textContent).toContain('admin.diagrams.corrections.emptyOpen');
  });

  it('„Reset“ asks first; 409 names the reason and reloads', async () => {
    await answer([row(1)]);
    confirm.ask.and.returnValues(of(false), of(true));
    const button = () => el.querySelector('.revert-btn') as HTMLButtonElement;
    button().click();
    await settle();
    http.expectNone(`${URL}/1/revert`);

    button().click();
    await settle();
    http.expectOne(`${URL}/1/revert`).flush({}, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(snack.warn).toHaveBeenCalledWith('admin.diagrams.corrections.stale');
    await answer([row(1, { canRevert: false })]);
    expect(button()).toBeNull();
  });

  it('switches to all, filters by book and steps back from an emptied last page', async () => {
    await answer([row(1)], 11);
    expect(el.querySelector('mat-paginator')).not.toBeNull();
    const cmp = fixture.debugElement.children[0].componentInstance as AdminDiagramCorrectionsComponent;
    cmp.goTo(2);
    list().flush({ items: [], total: 10, open: 10, page: 2, pageSize: 10 });
    expect((await answer([row(2)], 10)).request.params.get('page')).toBe('1');

    cmp.setStatus('all');
    expect((await answer([row(3, { reviewedAt: '2026-12-13T11:00:00Z', username: null, canRevert: false })])).request.params.get('status')).toBe('all');
    expect(el.querySelector('.row.done .who')!.textContent).toContain('admin.diagrams.corrections.deletedUser');
    expect(el.querySelector('.mark')!.textContent).toContain('admin.diagrams.corrections.autoMark');

    fixture.componentInstance.book.set(7);
    await settle();
    expect((await answer([])).request.params.get('ebookId')).toBe('7');
  });
});
