import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ChangePasswordCardComponent } from './change-password-card.component';

function make(authOverride?: any) {
  const auth = authOverride ?? {
    changePassword: jasmine.createSpy('changePassword').and.returnValue(of({})),
  };
  const snackbar = { success: jasmine.createSpy('success'), info: jasmine.createSpy('info') };
  const translate = { instant: (k: string) => k };
  const c = new ChangePasswordCardComponent(auth as any, snackbar as any, translate as any);
  return { c, auth, snackbar };
}

describe('ChangePasswordCardComponent', () => {
  it('refuses a mismatch without hitting the API', () => {
    const { c, auth, snackbar } = make();
    c.changePwdCurrent = 'old';
    c.changePwdNew = 'secret-1';
    c.changePwdConfirm = 'secret-2';
    c.changePassword();
    expect(auth.changePassword).not.toHaveBeenCalled();
    expect(snackbar.info).toHaveBeenCalledWith('profile.changePwd.mismatch');
  });

  it('zu kurz oder unvollständig: Grund, kein API-Aufruf', () => {
    const { c, auth, snackbar } = make();
    expect(c.blockedReason).toBe('profile.changePwd.needsAll');
    c.changePwdCurrent = 'old';
    c.changePwdNew = c.changePwdConfirm = 'seven77';
    expect(c.blockedReason).toBe('auth.reset.passwordHint');
    c.changePassword();
    expect(auth.changePassword).not.toHaveBeenCalled();
    expect(snackbar.info).toHaveBeenCalledWith('auth.reset.passwordHint');
  });

  it('calls auth.changePassword when the new passwords match', () => {
    const { c, auth, snackbar } = make();
    c.changePwdCurrent = 'old';
    c.changePwdNew = 'secret99';
    c.changePwdConfirm = 'secret99';
    c.changePassword();
    expect(auth.changePassword).toHaveBeenCalledWith('old', 'secret99');
    expect(snackbar.success).toHaveBeenCalledWith('profile.changePwd.done');
    expect(c.showChangePwd).toBeFalse();
  });

  it('maps a 401 to the wrongPassword message', () => {
    const auth = { changePassword: jasmine.createSpy('changePassword').and.returnValue(throwError(() => ({ status: 401 }))) };
    const { c, snackbar } = make(auth);
    c.changePwdCurrent = 'old';
    c.changePwdNew = 'secret99';
    c.changePwdConfirm = 'secret99';
    c.changePassword();
    expect(snackbar.info).toHaveBeenCalledWith('profile.changePwd.wrongPassword');
    expect(c.changingPwd).toBeFalse();
  });
});

describe('ChangePasswordCardComponent Formular (d15)', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [ChangePasswordCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: {} }, { provide: SnackbarService, useValue: {} }],
    });
    const fixture = TestBed.createComponent(ChangePasswordCardComponent);
    fixture.componentInstance.showChangePwd = true;
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('sagt unter dem gesperrten Knopf, was fehlt; mit gültigen Werten ist er frei', () => {
    const { fixture, el } = render();
    const inputs = Array.from(el.querySelectorAll('input'));
    const why = () => el.querySelector('.changepwd-why')?.textContent?.trim();
    const save = el.querySelector('.changepwd-actions button[mat-flat-button]') as HTMLButtonElement;
    const fill = (...v: string[]) => {
      inputs.forEach((i, n) => { i.value = v[n]; i.dispatchEvent(new Event('input')); });
      fixture.detectChanges();
    };
    expect(el.querySelector('mat-hint')?.textContent).toContain('auth.reset.passwordHint');
    expect([why(), save.disabled]).toEqual(['profile.changePwd.needsAll', true]);
    fill('old', 'seven77', 'seven77');
    expect([why(), save.disabled]).toEqual(['auth.reset.passwordHint', true]);
    fill('old', 'secret-1', 'secret-2');
    expect([why(), save.disabled]).toEqual(['profile.changePwd.mismatch', true]);
    fill('old', 'secret-1', 'secret-1');
    expect([why(), save.disabled]).toEqual([undefined, false]);
  });

  it('d16: Knopfzeile und Grund stehen an der linken Kante der Felder', () => {
    const { el } = render();
    document.body.appendChild(el);
    try {
      const left = (n: Element) => n.getBoundingClientRect().left;
      const field = left(el.querySelector('mat-form-field')!);
      expect(Math.abs(left(el.querySelector('.changepwd-actions button')!) - field)).toBeLessThanOrEqual(1);
      const why = document.createRange();
      why.selectNodeContents(el.querySelector('.changepwd-why')!);
      expect(Math.abs(why.getBoundingClientRect().left - field)).toBeLessThanOrEqual(1);
    } finally { el.remove(); }
  });

  it('drei Augen, jedes schaltet nur sein Feld', () => {
    const { fixture, el } = render();
    const eyes = el.querySelectorAll<HTMLButtonElement>('app-password-toggle button');
    expect(eyes.length).toBe(3);
    eyes[1].click();
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('input')).map(i => i.type)).toEqual(['password', 'text', 'password']);
  });
});
