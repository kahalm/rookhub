import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { DeleteAccountCardComponent } from './delete-account-card.component';

function make(authOverride?: any) {
  const auth = authOverride ?? {
    deleteAccount: jasmine.createSpy('deleteAccount').and.returnValue(of({})),
  };
  const snackbar = { success: jasmine.createSpy('success'), info: jasmine.createSpy('info') };
  const translate = { instant: (k: string) => k };
  const c = new DeleteAccountCardComponent(auth as any, snackbar as any, translate as any);
  return { c, auth, snackbar };
}

describe('DeleteAccountCardComponent', () => {
  it('d14-rk-profil-konto-loeschen-nicht-rot: der Einstieg ist der gefüllte Gefahrknopf', () => {
    TestBed.configureTestingModule({
      imports: [DeleteAccountCardComponent],
      providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: {} }, { provide: SnackbarService, useValue: {} }],
    });
    const fixture = TestBed.createComponent(DeleteAccountCardComponent);
    fixture.detectChanges();
    const classes = (fixture.nativeElement as HTMLElement).querySelector('button')!.classList;
    expect(classes).toContain('mat-mdc-unelevated-button');
    expect(classes).toContain('mat-warn');
  });

  it('is a no-op without a password, and calls auth.deleteAccount otherwise', () => {
    const { c, auth } = make();
    c.deletePassword = '';
    c.deleteAccount();
    expect(auth.deleteAccount).not.toHaveBeenCalled();

    c.deletePassword = 'pw';
    c.deleteAccount();
    expect(auth.deleteAccount).toHaveBeenCalledWith('pw');
  });

  it('maps a 401 to the wrongPassword message and re-enables the button', () => {
    const auth = { deleteAccount: jasmine.createSpy('deleteAccount').and.returnValue(throwError(() => ({ status: 401 }))) };
    const { c, snackbar } = make(auth);
    c.deletePassword = 'pw';
    c.deleteAccount();
    expect(snackbar.info).toHaveBeenCalledWith('profile.delete.wrongPassword');
    expect(c.deleting).toBeFalse();
  });

  it('nennt bei 409/429 den Grund aus dem Fehlercode', () => {
    for (const [status, code] of [[409, 'house_account_delete'], [429, 'login_throttled']] as const) {
      const auth = { deleteAccount: () => throwError(() => ({ status, error: { code } })) };
      const snackbar = { success: jasmine.createSpy('success'), info: jasmine.createSpy('info') };
      const translate = { instant: (k: string) => k === `apiErrors.${code}` ? `Text ${code}` : k };
      const c = new DeleteAccountCardComponent(auth as any, snackbar as any, translate as any);
      c.deletePassword = 'pw';
      c.deleteAccount();
      expect(snackbar.info).toHaveBeenCalledOnceWith(`Text ${code}`);
    }
  });

  it('cancelDelete resets the confirm state', () => {
    const { c } = make();
    c.showDelete = true;
    c.deletePassword = 'pw';
    c.cancelDelete();
    expect(c.showDelete).toBeFalse();
    expect(c.deletePassword).toBe('');
  });

  it('[open] klappt die Bestaetigung gleich auf (Profil mit ?section=delete, UX-023)', () => {
    const { c } = make();
    c.open = false;
    expect(c.showDelete).toBeFalse();
    c.open = true;
    expect(c.showDelete).toBeTrue();
  });
});

describe('DeleteAccountCardComponent Darstellung (d12-rk-profil-konto-loeschen-schmal)', () => {
  it('Bestätigung nutzt die Kartenbreite, nur das Feld bleibt schmal; Knöpfe links; Passwortfeld mit Auge', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter } = await import('@angular/router');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { AuthService } = await import('../../core/auth.service');
    TestBed.configureTestingModule({
      imports: [DeleteAccountCardComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { deleteAccount: () => of({}) } }],
    });
    const f = TestBed.createComponent(DeleteAccountCardComponent);
    f.componentRef.setInput('open', true);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.danger-confirm app-password-toggle')).not.toBeNull();
    const css = ((DeleteAccountCardComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ')
      .replace(/\[_ngcontent-%COMP%\]/g, '');
    expect(css).toMatch(/\.danger-confirm \{[^}]*max-width: 75ch/);
    expect(css).toMatch(/\.danger-confirm mat-form-field \{ ?max-width: 360px/);
    expect(css).toMatch(/\.danger-actions \{[^}]*justify-content: flex-start/);
  });
});
