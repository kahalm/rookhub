import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { LocaleService } from '../../../core/locale.service';
import { PreferencesService } from '../../../core/preferences.service';
import { ClubGameSummary } from './club-game-summary.service';
import { SummaryLanguageBarComponent } from './summary-language-bar.component';

describe('SummaryLanguageBarComponent (1.150.0)', () => {
  const done: ClubGameSummary = { status: 'done', markdown: '# x', requestedAt: null, doneAt: null, error: null, stale: false, model: null, lang: 'de', languages: ['de'] } as ClubGameSummary;

  function render(summary: ClubGameSummary, want: string, kind: 'club' | 'own' = 'club', canRequest = true) {
    TestBed.configureTestingModule({
      imports: [SummaryLanguageBarComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: PreferencesService, useValue: { serverProfile: () => of(null), saveToServer: () => {} } },
        { provide: LocaleService, useValue: { current: 'en', languages: [] } }],
    });
    const fixture = TestBed.createComponent(SummaryLanguageBarComponent);
    fixture.componentRef.setInput('summary', summary);
    fixture.componentRef.setInput('want', want);
    fixture.componentRef.setInput('kind', kind);
    fixture.componentRef.setInput('gameId', 7);
    fixture.componentRef.setInput('canRequest', canRequest);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, http: TestBed.inject(HttpTestingController) };
  }

  it('gleiche Sprache: nichts', () => {
    expect(render(done, 'de').el.querySelector('.lang-note')).toBeNull();
  });

  it('andere Sprache: Hinweis + Knopf; Vereinspartie fordert mit {lang} an und meldet „neu holen“', () => {
    const { fixture, el, http } = render(done, 'fr');
    expect(el.querySelector('.lang-text')?.textContent).toContain('games.summary.lang.shownIn');
    let refreshed = 0;
    fixture.componentInstance.refresh.subscribe(() => refreshed++);
    el.querySelector<HTMLButtonElement>('button.lang-request')!.click();
    const req = http.expectOne('/api/league/club/games/7/summary');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ lang: 'fr' });
    req.flush(done);
    expect(refreshed).toBe(1);
  });

  it('eigene Partie mit Text der Vereinspartie: übersetzen lässt man dort', () => {
    const { el, http } = render({ ...done, source: 'club', clubGameId: 38 } as ClubGameSummary, 'en', 'own');
    el.querySelector<HTMLButtonElement>('button.lang-request')!.click();
    expect(http.expectOne('/api/league/club/games/38/summary').request.body).toEqual({ lang: 'en' });
  });

  it('unterwegs: kein Knopf, sondern der Stand; gescheitert: wieder anfordern', () => {
    const pending = render({ ...done, translation: { lang: 'fr', status: 'running', requestedAt: null, runningSeconds: 3 } }, 'fr');
    expect(pending.el.querySelector('button.lang-request')).toBeNull();
    expect(pending.el.querySelector('.lang-text')?.textContent).toContain('games.summary.lang.running');
    pending.fixture.destroy();
    TestBed.resetTestingModule();
    const failed = render({ ...done, translation: { lang: 'fr', status: 'failed', requestedAt: null, error: 'x' } }, 'fr');
    expect(failed.el.querySelector('.lang-text')?.textContent).toContain('games.summary.lang.failed');
    expect(failed.el.querySelector('button.lang-request')).not.toBeNull();
  });

  it('über einen Teilen-Link (canRequest = false): nur der Hinweis', () => {
    expect(render(done, 'fr', 'club', false).el.querySelector('button.lang-request')).toBeNull();
  });
});
