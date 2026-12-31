import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { OfflineService } from '../../core/offline.service';
import { SnackbarService } from '../../core/snackbar.service';
import { OfflineSettingsCardComponent } from './offline-settings-card.component';

function make(offlineOverride?: any) {
  const offline = offlineOverride ?? {
    puzzleCount: 10, endlessRuns: 2,
    setPuzzleCount: jasmine.createSpy('setPuzzleCount'),
    setEndlessRuns: jasmine.createSpy('setEndlessRuns'),
    cacheSizeBytes: () => 0, cachedBookCount: () => 0, cachedRepertoireCount: () => 0,
    clearAll: jasmine.createSpy('clearAll'),
  };
  const offlineQueue = { pendingCount: () => 0 };
  const snackbar = { success: jasmine.createSpy('success') };
  const translate = { instant: (k: string) => k, currentLang: () => 'de' };
  const c = new OfflineSettingsCardComponent(offline as any, offlineQueue as any, snackbar as any, translate as any);
  return { c, offline, snackbar };
}

describe('OfflineSettingsCardComponent', () => {
  it('ngOnInit seeds the counts and cache size from the offline service', () => {
    const { c } = make();
    c.ngOnInit();
    expect(c.offlinePuzzleCount).toBe(10);
    expect(c.offlineEndlessRuns).toBe(2);
    expect(c.offlineSize).toBe('0\xa0B');
  });

  it('saveOffline pushes the counts into the offline service and reflects clamped values', () => {
    const offline = {
      puzzleCount: 20, endlessRuns: 5,
      setPuzzleCount: jasmine.createSpy('setPuzzleCount'),
      setEndlessRuns: jasmine.createSpy('setEndlessRuns'),
      cacheSizeBytes: () => 0, cachedBookCount: () => 0, cachedRepertoireCount: () => 0,
      clearAll: jasmine.createSpy('clearAll'),
    };
    const { c } = make(offline);
    c.offlinePuzzleCount = 999;
    c.offlineEndlessRuns = 999;
    c.saveOffline();
    expect(offline.setPuzzleCount).toHaveBeenCalledWith(999);
    expect(offline.setEndlessRuns).toHaveBeenCalledWith(999);
    // geklemmte Werte aus dem Service zurückgespiegelt
    expect(c.offlinePuzzleCount).toBe(20);
    expect(c.offlineEndlessRuns).toBe(5);
  });

  it('clearOfflineCache clears the cache, refreshes size and shows success', () => {
    const { c, offline, snackbar } = make();
    c.clearOfflineCache();
    expect(offline.clearAll).toHaveBeenCalled();
    expect(snackbar.success).toHaveBeenCalledWith('profile.offline.cleared');
  });
});

describe('OfflineSettingsCardComponent cacheDetail', () => {
  it('lists books and repertoires only when present', () => {
    const offline = {
      puzzleCount: 10, endlessRuns: 2,
      setPuzzleCount: () => {}, setEndlessRuns: () => {},
      cacheSizeBytes: () => 1024,
      cachedBookCount: () => 2, cachedRepertoireCount: () => 1,
      clearAll: () => {},
    };
    const { c } = make(offline);
    c.ngOnInit();
    expect(c.offlineSize).withContext('in der App-Sprache (d14-rk-dateigroesse-app-sprache)').toBe('1,0\xa0kB');
    expect(c.cacheDetail).toBe(' (profile.offline.books, profile.offline.repertoiresOne)');
    c.offlineBooks = 0;
    c.offlineRepertoires = 0;
    expect(c.cacheDetail).toBe('');
  });
});

describe('OfflineSettingsCardComponent Abstand (d15-rk-profil-offline-feld-klebt)', () => {
  it('20 px zwischen Erklärsatz und erstem Feld — die schwebende Beschriftung klebt nicht am Satz', () => {
    const { offline } = make();
    TestBed.configureTestingModule({
      imports: [OfflineSettingsCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: OfflineService, useValue: offline }, { provide: OfflineQueueService, useValue: { pendingCount: () => 0 } },
        { provide: SnackbarService, useValue: {} }],
    });
    const fixture = TestBed.createComponent(OfflineSettingsCardComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const gap = el.querySelector('mat-form-field')!.getBoundingClientRect().top - el.querySelector('.offline-hint')!.getBoundingClientRect().bottom;
    expect(Math.round(gap)).toBe(20);
  });
});
