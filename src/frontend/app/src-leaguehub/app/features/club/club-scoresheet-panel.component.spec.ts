import { ComponentFixture, TestBed, fakeAsync, flush, flushMicrotasks } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ClubClient } from '../../core/club-api.service';
import { ScoresheetUploadStore } from './scoresheet-upload-store';
import { ClubScoresheetPanelComponent } from './club-scoresheet-panel.component';

describe('ClubScoresheetPanelComponent', () => {
  let fixture: ComponentFixture<ClubScoresheetPanelComponent>;
  let api: jasmine.SpyObj<ClubClient>;
  let store: ScoresheetUploadStore;

  beforeEach(() => {
    api = jasmine.createSpyObj<ClubClient>('ClubClient', ['scans', 'scoresheetStatus', 'upload', 'discard']);
    api.scans.and.resolveTo([]);
    api.scoresheetStatus.and.resolveTo({ available: true, dailyLimit: 10, usedToday: 0, languages: [{ code: 'de', name: 'Deutsch', pieces: 'KDTLS' }] });
    store = new ScoresheetUploadStore({ client: api, share: null, isManager: false, openScans: async () => [],
      confirm: async () => true, kind: () => 'formular' });
    TestBed.configureTestingModule({ imports: [ClubScoresheetPanelComponent], providers: [provideRouter([])] });
    fixture = TestBed.createComponent(ClubScoresheetPanelComponent);
    fixture.componentRef.setInput('store', store);
  });
  afterEach(() => store.dispose());

  it('ohne Status „Lade …", danach Fotofeld; hochladen leert das Feld', fakeAsync(() => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Lade …');
    void store.loadStatus();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.textContent).toContain('Claude (Anthropic, USA)');
    const input = el.querySelector('input[type=file][accept^="image"]') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'bogen.jpg', { type: 'image/jpeg' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(el.querySelector('.chosen')?.textContent).toContain('bogen.jpg');
    api.upload.and.resolveTo({ ref: '7', scan: { id: 7, status: 'pending', notationLanguage: 'de', createdAt: new Date().toISOString(),
      rounds: 0, moveCount: 0, uncertainCount: 0, unresolvedCount: 0 } });
    (el.querySelector('.actions .btn-pri') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(input.value).toBe('');
    expect(el.querySelector('.scan-list .scan-clock')).not.toBeNull();             // wird gelesen: Uhr läuft
    store.dispose();
    flush();
  }));

  // UI-Sweep 2026-11-30 (d12-l-formular-intro-zu-lang, -einlesen-gesperrt-ohne-grund, -fragezeichen-platzhalter)
  it('Einleitung ein Satz + ⓘ, gesperrter Knopf nennt den Grund, ungelesenes Formular ohne „? – ?“', fakeAsync(() => {
    api.scans.and.resolveTo([{ ref: '9', scan: { id: 9, status: 'pending', notationLanguage: 'de', createdAt: '2026-11-30T14:05:00',
      rounds: 0, moveCount: 0, uncertainCount: 0, unresolvedCount: 0, white: null, black: null } }] as never);
    void store.loadStatus();
    void store.loadScans();
    flushMicrotasks();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const intro = el.querySelector('p.scan-intro') as HTMLElement;
    expect(intro.classList).toContain('small');
    expect(intro.textContent).not.toContain('ein paar Minuten');
    (intro.querySelector('.chk-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.scan-intro-info')?.textContent).toContain('ein paar Minuten');
    const btn = el.querySelector('.actions .btn-pri') as HTMLButtonElement;
    expect(btn.disabled).toBeTrue();
    expect(el.querySelector('#sc-why')?.textContent).toContain('Erst ein Foto des Formulars wählen.');
    expect(btn.getAttribute('aria-describedby')).toBe('sc-why');
    expect(el.querySelector('.scan-list')?.textContent).toContain('Formular vom 30.11.');
    expect(el.querySelector('.scan-list')?.textContent).not.toContain('? – ?');
    store.dispose();
    flush();
  }));

  it('weitere Fotos: Beschriftung „Seite N" bzw. „weiteres Foto von Seite N", Umschalter „Neue Seite | Dieselbe Seite"', fakeAsync(() => {
    void store.loadStatus();
    flushMicrotasks();
    store.pickMany({ target: { files: [new File(['a'], 'a.jpg'), new File(['b'], 'b.jpg')], value: '' } } as unknown as Event);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const row = () => el.querySelector('.extra-page') as HTMLElement;
    expect(row().textContent).toContain('Seite 2');
    const [next, same] = Array.from(row().querySelectorAll('.page-kind button')) as HTMLButtonElement[];
    expect(next.getAttribute('aria-pressed')).toBe('true');
    expect(same.getAttribute('aria-pressed')).toBe('false');
    same.click();
    fixture.detectChanges();
    expect(store.layout()).toEqual([1, 1]);
    expect(row().textContent).toContain('weiteres Foto von Seite 1');
    expect(same.getAttribute('aria-pressed')).toBe('true');
    (row().querySelector('.move-up') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(store.photo()?.name).toBe('b.jpg');
    expect(el.querySelector('.chosen')?.textContent).toContain('b.jpg');
    store.dispose();
    flush();
  }));
});
