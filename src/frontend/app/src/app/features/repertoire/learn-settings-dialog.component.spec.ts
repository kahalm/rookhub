import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { LearnSettingsDialogComponent } from './learn-settings-dialog.component';
import { LEARN_SETTINGS_KEY, readLearnSettings } from './repertoire-learn-settings';

describe('LearnSettingsDialogComponent', () => {
  const close = jasmine.createSpy('close');
  beforeEach(() => {
    localStorage.removeItem(LEARN_SETTINGS_KEY);
    close.calls.reset();
    TestBed.configureTestingModule({
      imports: [LearnSettingsDialogComponent],
      providers: [provideTranslateService(), { provide: MatDialogRef, useValue: { close } }],
    });
  });
  afterEach(() => localStorage.removeItem(LEARN_SETTINGS_KEY));

  it('Aufteilung erscheint erst ab zwei Zügen; gespeichert wird erst mit „Speichern“', () => {
    const f = TestBed.createComponent(LearnSettingsDialogComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const click = (sel: string, times = 1) => { for (let i = 0; i < times; i++) { el.querySelector<HTMLButtonElement>(sel)!.click(); f.detectChanges(); } };
    expect([el.querySelector('.even'), el.querySelector('.whole')]).toEqual([null, null]);
    expect(el.querySelector<HTMLButtonElement>('.size .less')!.disabled).toBeTrue();
    click('.size .more', 6);
    expect(el.querySelector('.even')).not.toBeNull();
    expect(f.componentInstance.examples()).toEqual([{ n: 8, parts: '4 + 4' }, { n: 15, parts: '5 + 5 + 5' }]);
    f.componentInstance.set({ even: false });
    expect(f.componentInstance.examples()).toEqual([{ n: 8, parts: '7 + 1' }, { n: 15, parts: '7 + 7 + 1' }]);
    click('.passes .less');
    expect(readLearnSettings().size).toBe(1);
    click('.only-new button');
    click('.read button');
    click('.save');
    const saved = { size: 7, even: false, passes: 2, whole: true, onlyNew: true, read: false, secondBoard: 1100 };
    expect(readLearnSettings()).toEqual(saved);
    expect(close).toHaveBeenCalledOnceWith(saved);
  });
});
