import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from './auth.service';
import { LoginFollowUpService } from './login-follow-up.service';
import { PreferencesService } from './preferences.service';
import { provideProfileOnStart } from './profile-on-start';

describe('provideProfileOnStart', () => {
  function start(isLoggedIn: boolean): jasmine.Spy {
    const refreshProfile = jasmine.createSpy('refreshProfile').and.resolveTo();
    TestBed.configureTestingModule({ providers: [
      provideProfileOnStart(),
      { provide: AuthService, useValue: { isLoggedIn } },
      { provide: LoginFollowUpService, useValue: { refreshProfile } },
    ] });
    TestBed.inject(ApplicationInitStatus);
    return refreshProfile;
  }

  it('angemeldet: holt beim Laden der Seite das Profil, ohne Anmeldung nicht', () => {
    expect(start(true)).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    expect(start(false)).not.toHaveBeenCalled();
  });

  it('refreshProfile fragt über den PreferencesService', async () => {
    const serverProfile = jasmine.createSpy('serverProfile').and.returnValue(of(null));
    TestBed.configureTestingModule({ providers: [{ provide: PreferencesService, useValue: { serverProfile } }] });
    await TestBed.inject(LoginFollowUpService).refreshProfile();
    expect(serverProfile).toHaveBeenCalledOnceWith();
  });
});
