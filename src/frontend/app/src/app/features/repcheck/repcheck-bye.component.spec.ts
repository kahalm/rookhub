import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { renderAfterHttpInterceptor } from '../../core/render-after-http.interceptor';
import { LocaleService } from '../../core/locale.service';
import { RepcheckByeComponent, UNINSTALL_URL, readUninstallParams } from './repcheck-bye.component';

const ID = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';

describe('RepcheckByeComponent (/repcheck/bye)', () => {
  let http: HttpTestingController;
  let applyUnsaved: jasmine.Spy;

  async function open(query: Record<string, string>) {
    await TestBed.configureTestingModule({
      imports: [RepcheckByeComponent],
      providers: [
        provideHttpClient(withInterceptors([renderAfterHttpInterceptor])), provideHttpClientTesting(),
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const locale = TestBed.inject(LocaleService);
    spyOnProperty(locale, 'current', 'get').and.returnValue('en');
    applyUnsaved = spyOn(locale, 'applyUnsaved');
    const fixture = TestBed.createComponent(RepcheckByeComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }
  const el = (f: { nativeElement: HTMLElement }) => f.nativeElement;

  beforeEach(() => { http = undefined as unknown as HttpTestingController; });
  afterEach(() => http?.verify());

  it('meldet den Besuch beim Laden genau einmal, mit den Werten aus der Adresse', async () => {
    const f = await open({ v: '1.80.0', b: 'Firefox', l: 'de', i: ID });
    const req = http.expectOne(UNINSTALL_URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ installId: ID, version: '1.80.0', browser: 'firefox', lang: 'de' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await f.whenStable();
    http.expectNone(UNINSTALL_URL);
  });

  it('ein Fehler beim Besuch bleibt still, die Seite bleibt bedienbar', async () => {
    const f = await open({});
    http.expectOne(UNINSTALL_URL).flush({}, { status: 500, statusText: 'err' });
    await f.whenStable();
    expect(el(f).querySelector('[data-testid="bye-error"]')).toBeNull();
    expect(el(f).querySelectorAll('mat-radio-button').length).toBe(6);
  });

  it('d14: „freiwillig“ steht als Hinweis unter dem Feld, der Zähler bleibt', async () => {
    const f = await open({});
    http.expectOne(UNINSTALL_URL).flush(null);
    await f.whenStable();
    const hints = Array.from(el(f).querySelectorAll('mat-hint')).map(h => h.textContent!.trim());
    expect(hints).toContain('common.optional');
    expect(el(f).querySelector('[data-testid="bye-count"]')).not.toBeNull();
  });

  it('ungültige oder fehlende Parameter werden null', () => {
    const p = readUninstallParams(convertToParamMap({ v: 'x<script>', b: 'safari', l: 'xx', i: 'not-a-uuid' }));
    expect(p).toEqual({ installId: null, version: null, browser: null, lang: null });
    expect(readUninstallParams(convertToParamMap({}))).toEqual({ installId: null, version: null, browser: null, lang: null });
  });

  it('zeigt die Seite in der Sprache aus l, ohne sie zu speichern, und stellt beim Verlassen zurück', async () => {
    const f = await open({ l: 'hr' });
    http.expectOne(UNINSTALL_URL).flush(null);
    expect(applyUnsaved).toHaveBeenCalledOnceWith('hr');
    f.destroy();
    expect(applyUnsaved).toHaveBeenCalledWith('en');
  });

  it('Absenden schickt Grund und Text und zeigt danach den Dank', async () => {
    const f = await open({ v: '1.80.0', b: 'chrome', l: 'en', i: ID });
    http.expectOne(UNINSTALL_URL).flush(null);
    const c = f.componentInstance;
    c.pickReason('no_repertoire');
    c.onText('  Wusste nicht, womit  ');
    c.submit();
    const req = http.expectOne(UNINSTALL_URL);
    expect(req.request.body).toEqual({ installId: ID, version: '1.80.0', browser: 'chrome', lang: 'en',
      reason: 'no_repertoire', text: 'Wusste nicht, womit' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await f.whenStable();
    const done = el(f).querySelector('[data-testid="bye-done"]')!;
    expect(done).not.toBeNull();
    const mid = (n: Element) => { const r = n.getBoundingClientRect(); return r.left + r.width / 2; };
    expect(Math.abs(mid(done.querySelector('app-gold-icon')!) - mid(done))).withContext('Herz mittig').toBeLessThanOrEqual(1);
    expect(el(f).querySelector('form')).toBeNull();
  });

  it('ohne Grund und Text: Hinweis statt Anfrage', async () => {
    const f = await open({});
    http.expectOne(UNINSTALL_URL).flush(null);
    (el(f).querySelector('[data-testid="bye-submit"]') as HTMLButtonElement).click();
    await f.whenStable();
    http.expectNone(UNINSTALL_URL);
    expect(el(f).querySelector('[data-testid="bye-empty"]')).not.toBeNull();
  });

  it('Fehler beim Absenden wird sichtbar gemeldet, die Eingabe bleibt', async () => {
    const f = await open({});
    http.expectOne(UNINSTALL_URL).flush(null);
    f.componentInstance.pickReason('bug');
    f.componentInstance.submit();
    http.expectOne(UNINSTALL_URL).flush({}, { status: 500, statusText: 'err' });
    await f.whenStable();
    expect(el(f).querySelector('[data-testid="bye-error"]')).not.toBeNull();
    expect(el(f).querySelector('[data-testid="bye-done"]')).toBeNull();
    expect(f.componentInstance.reason()).toBe('bug');
  });

  it('Freitext höchstens 500 Zeichen, mit Zähler', async () => {
    const f = await open({});
    http.expectOne(UNINSTALL_URL).flush(null);
    const ta = el(f).querySelector('[data-testid="bye-text"]') as HTMLTextAreaElement;
    expect(ta.getAttribute('maxlength')).toBe('500');
    f.componentInstance.onText('x'.repeat(620));
    await f.whenStable();
    expect(f.componentInstance.text().length).toBe(500);
    expect(el(f).querySelector('[data-testid="bye-count"]')!.textContent).toContain('500 / 500');
    f.componentInstance.submit();
    const req = http.expectOne(UNINSTALL_URL);
    expect(req.request.body.text.length).toBe(500);
    req.flush(null);
  });
});
