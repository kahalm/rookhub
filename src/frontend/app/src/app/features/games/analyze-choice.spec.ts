import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { AnalyzeGameService } from './analyze-game.service';

describe('AnalyzeGameService: Bewertungen beim Öffnen', () => {
  let svc: AnalyzeGameService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' })] });
    svc = TestBed.inject(AnalyzeGameService);
    http = TestBed.inject(HttpTestingController);
  });

  it('ohne gespeicherte Vorgabe gilt „je nach Partie“; einmal je Sitzung geholt', () => {
    const got: string[] = [];
    svc.loadMode().subscribe(m => got.push(m));
    http.expectOne('/api/view-state/analyze.choice').flush(null, { status: 204, statusText: 'No Content' });
    svc.loadMode().subscribe(m => got.push(m));
    expect(got).toEqual(['ask', 'ask']);
    http.verify();
  });

  it('setMode speichert je Nutzer und gilt sofort', () => {
    svc.setMode('blind');
    expect(http.expectOne(r => r.method === 'PUT' && r.url === '/api/view-state/analyze.choice').request.body).toEqual({ mode: 'blind' });
    let got = '';
    svc.loadMode().subscribe(m => got = m);
    expect(got).toBe('blind');
    http.verify();
  });
});
