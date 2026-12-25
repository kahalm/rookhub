import { EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { AuthService } from './auth.service';
import { LoginFollowUpService } from './login-follow-up.service';

/**
 * Beim Laden der Seite das Profil einer bestehenden Anmeldung holen: was am Konto geändert wurde (Zugschreibweise), gilt so
 * auch auf Geräten, die angemeldet bleiben. Hält den Start nicht auf; ohne Anmeldung keine Anfrage.
 */
export function provideProfileOnStart(): EnvironmentProviders {
  return provideAppInitializer(() => { if (inject(AuthService).isLoggedIn) void inject(LoginFollowUpService).refreshProfile(); });
}
