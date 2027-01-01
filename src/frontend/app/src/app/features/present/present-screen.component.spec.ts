import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { EVENT_SOURCE_FACTORY } from '../../core/event-source';
import { FakeEventSource } from '../../testing/fake-event-source';
import { PresentScreenComponent } from './present-screen.component';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('PresentScreenComponent (eigener Bildschirm)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    FakeEventSource.reset();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: EVENT_SOURCE_FACTORY, useValue: FakeEventSource.factory }] });
    http = TestBed.inject(HttpTestingController);
  });

  const start = () => { const f = TestBed.createComponent(PresentScreenComponent); f.detectChanges(); return f; };
  const code = (c: string, minutes = 15) => http.expectOne('/api/presentations/screens')
    .flush({ id: 'id-' + c, code: c, codeExpiresAt: new Date(Date.now() + minutes * 60_000).toISOString() });

  it('zeigt den Code, danach die Bilder und nach dem Ende einen neuen Code', fakeAsync(() => {
    const f = start(), el = f.nativeElement as HTMLElement;
    code('123456'); f.detectChanges();
    expect(el.querySelector('.code')!.textContent).toContain('123 456');
    expect(f.componentInstance.connectUrl('123456')).toMatch(/\/present\/connect#code=123456$/);
    const stream = FakeEventSource.last();
    expect(stream.url).toBe('/api/presentations/screens/id-123456/stream');
    stream.emit('paired', {}); f.detectChanges();
    expect(el.querySelector('.code')).withContext('ein benutzter Code gilt nicht mehr').toBeNull();
    stream.emit('frame', { fen: START, flipped: false, title: 'Muster', caption: '1.e4' }); f.detectChanges();
    expect(el.querySelector('h1')!.textContent).toContain('Muster');
    expect(el.querySelector('app-chess-board')).not.toBeNull();
    expect(el.querySelector('.notes')).toBeNull();
    stream.emit('frame', { fen: START, flipped: false, eval: '+0.30', depth: 21, lines: [{ eval: '+0.30', san: '1. e4 e5' }, { eval: '-0.10', san: '1. d4 d5' }] }); f.detectChanges();
    expect([...el.querySelectorAll('.lines li')].map(x => x.textContent!.trim())).toEqual(['+0.30 1. e4 e5', '-0.10 1. d4 d5']);
    expect([...el.querySelectorAll('.lines b')].map(x => x.classList.contains('black'))).toEqual([false, true]);
    expect(el.querySelector('.depth')).not.toBeNull();
    expect(el.querySelector('.eval')).withContext('steht schon an der ersten Linie').toBeNull();
    stream.emit('end', {});
    code('654321'); f.detectChanges();
    expect(el.querySelector('.code')!.textContent).toContain('654 321');
    f.destroy(); tick(1000);
  }));

  it('ein abgelaufener Code wird ersetzt, eine laufende Präsentation nicht', fakeAsync(() => {
    const f = start();
    code('111111', 1); tick(60_000);
    code('222222', 1);
    FakeEventSource.last().emit('paired', {});
    tick(120_000);
    http.expectNone('/api/presentations/screens');
    f.destroy();
  }));

  it('reißt der Strom ab, versucht er es am selben Bildschirm und erst dann mit neuem Code', fakeAsync(() => {
    const f = start();
    code('123456');
    for (let i = 0; i < PresentScreenComponent.Retries; i++) {
      FakeEventSource.last().fail(true); tick(PresentScreenComponent.RetryMs);
      http.expectNone('/api/presentations/screens');
    }
    expect(new Set(FakeEventSource.all.map(s => s.url)).size).toBe(1);
    FakeEventSource.last().fail(true); tick(PresentScreenComponent.RetryMs);
    code('222222');
    f.destroy(); tick(1000);
  }));
});
