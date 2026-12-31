import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ExtRoundLine, LiveExtLineComponent } from './live-ext-line.component';

describe('LiveExtLineComponent', () => {
  let f: ComponentFixture<LiveExtLineComponent>;
  const line = (over: Partial<ExtRoundLine> = {}): ExtRoundLine =>
    ({ roundId: 'fnmEB1kH', title: null, url: null, error: null, pending: [], ...over });
  const el = () => f.nativeElement as HTMLElement;

  function show(over: Partial<ExtRoundLine>): void {
    f = TestBed.createComponent(LiveExtLineComponent);
    f.componentRef.setInput('round', line(over));
    f.detectChanges();
  }

  beforeEach(() => TestBed.configureTestingModule({
    imports: [LiveExtLineComponent], providers: [provideTranslateService({ fallbackLang: 'en' })],
  }));

  it('verlinkt ohne gemeldete Adresse die Lichess-Runde, mit Adresse diese', () => {
    show({});
    expect(el().querySelector('a')!.href).toContain('lichess.org');
    expect(el().querySelector('a')!.textContent).toContain('tournaments.live.extLoading · lichess.org');
    show({ title: 'Open · Runde 2', url: 'https://example.org/r2' });
    expect(el().querySelector('a')!.href).toBe('https://example.org/r2');
    expect(el().querySelector('a')!.textContent).toContain('Open · Runde 2');
  });

  it('fehlende Partien: Einzahl bei einer, sonst Mehrzahl; ohne fehlende keine Wartezeile', () => {
    show({ pending: ['a'] });
    expect(el().querySelector('.muted')!.textContent).toBe('tournaments.live.extPendingOne');
    show({ pending: ['a', 'b'] });
    expect(el().querySelector('.muted')!.textContent).toBe('tournaments.live.extPending');
    show({});
    expect(el().querySelector('.muted')).toBeNull();
  });

  it('Fehler: Meldung und „Entfernen“ statt der Wartezeile', () => {
    show({ error: 'weg', pending: ['a'] });
    const removed = jasmine.createSpy('removed');
    f.componentInstance.removed.subscribe(removed);
    expect(el().querySelector('.muted')!.textContent).toBe('weg');
    // Laden und Fehler stehen nie zugleich da (d14-t-live-uebertragung-laedt-trotz-fehler)
    expect(el().querySelector('a')!.textContent).toContain('tournaments.live.extUnnamed · lichess.org');
    expect(el().textContent).not.toContain('extLoading');
    el().querySelector('button')!.click();
    expect(removed).toHaveBeenCalledTimes(1);
  });

  // d15-t-live-extern-symbol-abgesetzt: das Symbol stand bei umbrochenem Text abgesetzt in der Mitte rechts
  it('langer Titel: das Symbol steht am Ende der letzten Zeile', () => {
    show({ title: 'Internationales Schnellschachturnier der Musterstadt · Runde 7 von 9', url: 'https://example.org/r7' });
    el().style.cssText = 'display: block; width: 250px';
    const link = el().querySelector('a')!;
    expect(link.getClientRects().length).toBeGreaterThan(1);
    const icon = el().querySelector('.inline-icon')!.getBoundingClientRect();
    expect(Math.abs(icon.bottom - link.getBoundingClientRect().bottom)).toBeLessThanOrEqual(6);
  });
});
