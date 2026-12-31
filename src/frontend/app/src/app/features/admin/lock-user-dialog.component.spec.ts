import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { registerFormatLocaleData } from '../../core/locale-data';
import { LockUserDialogComponent } from './lock-user-dialog.component';
import { lockEndFromDate, todayIso } from './lock-user.util';

/** Codereview P-4: „Sperren …“-Dialog — bis einschließlich eines Tages oder unbefristet, Grund optional. */
describe('LockUserDialogComponent', () => {
  beforeAll(() => registerFormatLocaleData());

  function render() {
    const close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [LockUserDialogComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: LOCALE_ID, useValue: 'de' },
        { provide: MAT_DIALOG_DATA, useValue: { username: 'spam' } },
        { provide: MatDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(LockUserDialogComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, close, el: fixture.nativeElement as HTMLElement };
  }

  it('Vorgabe: bis zu einem Tag (in sieben Tagen); Sperren liefert dessen Ende und den getrimmten Grund', async () => {
    const { c, close, el, fixture } = render();
    await fixture.whenStable();
    fixture.detectChanges();
    // d14: Datum in der App-Sprache statt des nativen Felds in der Browsersprache
    expect(el.querySelector('input[type=date]')).toBeNull();
    const [y, m, d] = c.day().split('-');
    expect((el.querySelector('app-iso-date-field input') as HTMLInputElement).value).toBe(`${d}.${m}.${y}`);
    expect(el.querySelector('mat-form-field.reason textarea')).not.toBeNull();
    c.reason.set('  Spam ');
    c.submit();
    expect(close).toHaveBeenCalledWith({ until: lockEndFromDate(c.day()), reason: 'Spam' });
  });

  it('d14-rk-optional-im-feldlabel: „Optional“ steht im Hinweis, nicht in der Beschriftung (en/de/hr/hu)', async () => {
    const { el } = render();
    const field = el.querySelector('mat-form-field.reason')!;
    expect(field.querySelector('mat-label')!.textContent).toBe('admin.users.lock.reasonLabel');
    expect(field.querySelector('mat-hint')!.textContent!.trim()).toBe('admin.users.lock.reasonHint');
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      const i18n = await (await fetch(`/i18n/${lang}.json`)).json();
      expect(i18n.admin.users.lock.reasonLabel).withContext(lang).not.toMatch(/[()]/);
      expect(i18n.admin.users.lock.reasonHint).withContext(lang).toContain(i18n.common.optional);
    }
  });

  it('d15: genau zwei Material-Knöpfe in einer benannten Gruppe; ein change des Datumsfelds ändert die Auswahl nicht', async () => {
    const { c, el, fixture } = render();
    await fixture.whenStable();
    fixture.detectChanges();
    const group = el.querySelector('mat-radio-group')!;
    expect(group.getAttribute('aria-label')).toBe('admin.users.lock.title');
    const buttons = [...el.querySelectorAll('mat-radio-button')];
    expect(buttons.length).toBe(2);
    expect(buttons.every(b => group.contains(b))).toBeTrue();
    expect(el.querySelectorAll('input[type=radio]').length).toBe(2);
    expect(buttons[0].querySelector('input')!.checked).toBeTrue();
    for (const b of buttons) expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    el.querySelector('app-iso-date-field input')!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(c.mode()).toBe('until');
  });

  it('unbefristet liefert until = null, ohne Datumsfeld', async () => {
    const { c, close, el, fixture } = render();
    await fixture.whenStable();
    el.querySelectorAll('mat-radio-button')[1].querySelector('input')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-iso-date-field')).toBeNull();
    c.submit();
    expect(close).toHaveBeenCalledWith({ until: null, reason: '' });
  });

  it('ein Tag vor heute oder ein leeres Feld schließt nicht, sondern meldet sich', () => {
    const { c, close, el, fixture } = render();
    c.day.set('2000-01-01');
    c.submit();
    c.day.set('');
    c.submit();
    fixture.detectChanges();
    expect(close).not.toHaveBeenCalled();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('admin.users.lock.invalidDate');
    c.day.set(todayIso());
    c.submit();
    expect(close).toHaveBeenCalled();
  });
});
