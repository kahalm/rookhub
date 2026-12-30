import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@rh/core/auth.service';
import { BehaviorSubject } from 'rxjs';
import { ClubContextService, leagueClubInterceptor } from './club-context.service';
import { TEST_CLUB, provideTestClub } from './club-context.testing';
import { SHARE_REVOKES_KEY, ShareRevokeFailures } from './share-revoke-failures';

const OTHER = { ...TEST_CLUB, id: 2, name: 'SK Weiler' };
const URL = '/api/league/share/T1';

describe('ShareRevokeFailures', () => {
  let user: BehaviorSubject<{ userId: number } | null>;
  let http: HttpTestingController;

  function start(userId: number | null = 7): ShareRevokeFailures {
    TestBed.resetTestingModule();
    user = new BehaviorSubject(userId === null ? null : { userId });
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([leagueClubInterceptor])), provideHttpClientTesting(),
      { provide: AuthService, useValue: { currentUser$: user } }, provideTestClub(TEST_CLUB, [TEST_CLUB, OTHER])] });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(ShareRevokeFailures);
  }
  const settle = () => new Promise(r => setTimeout(r));
  const answer = async (method: string, status: number) => {
    const req = http.expectOne(r => r.method === method && r.url === URL);
    if (status < 300) req.flush(null, { status, statusText: 'x' }); else req.error(new ProgressEvent('x'), { status, statusText: 'x' });
    await settle();
    return req.request;
  };
  const shown = (s: ShareRevokeFailures) => s.shown().map(f => [f.token, f.busy]);
  async function failed(s: ShareRevokeFailures) {
    const done = s.revoke(s.ref('T1', 'Schwaz – Absam'));
    await answer('DELETE', 500);
    expect(await done).toBeFalse();
  }

  beforeEach(() => sessionStorage.removeItem(SHARE_REVOKES_KEY));
  afterEach(() => { http.verify(); sessionStorage.removeItem(SHARE_REVOKES_KEY); });

  it('404: erledigt, wenn es den Link nicht mehr gibt; gehört er einem anderen Verein, gilt er weiter', async () => {
    const s = start();
    const gone = s.revoke(s.ref('T1', 'x'));
    await answer('DELETE', 404); await answer('GET', 404);
    expect(await gone).toBeTrue();
    expect(shown(s)).toEqual([]);

    for (const status of [200, 403, 500]) {
      const foreign = s.revoke(s.ref('T1', 'x'));
      await answer('DELETE', 404); await answer('GET', status);
      expect(await foreign).withContext(`${status}`).toBeFalse();
      expect(shown(s)).toEqual([['T1', false]]);
    }
  });

  it('auch die Wiederholung wertet „schon widerrufen“ als erledigt und fragt für den Verein des Links', async () => {
    const s = start();
    await failed(s);
    TestBed.inject(ClubContextService).select(2);
    const again = s.retry(s.shown()[0]);
    expect((await answer('DELETE', 404)).params.get('club')).toBe('1');
    await answer('GET', 404); await again;
    expect(shown(s)).toEqual([]);
    expect(sessionStorage.getItem(SHARE_REVOKES_KEY)).toBeNull();
  });

  it('nur das Konto sieht und wiederholt es, das widerrufen wollte, auch wenn es sich mitten in der Anfrage abmeldet', async () => {
    const s = start();
    const done = s.revoke(s.ref('T1', 'x'));
    user.next(null);
    await answer('DELETE', 500); await done;
    expect([shown(s), sessionStorage.getItem(SHARE_REVOKES_KEY)]).toEqual([[], null]);
    user.next({ userId: 8 });
    expect([shown(s), sessionStorage.getItem(SHARE_REVOKES_KEY)]).toEqual([[], null]);
    user.next({ userId: 7 });
    expect(shown(s)).toEqual([['T1', false]]);
    const [mine] = s.shown();
    user.next({ userId: 8 });
    await s.retry(mine);   // http.verify(): keine Anfrage mit fremden Rechten
  });

  it('übersteht das Neuladen; Abmelden und ein anderes Konto räumen den Schlüssel', async () => {
    await failed(start());
    const s = start();
    expect(shown(s)).toEqual([['T1', false]]);
    expect(s.shown()[0].club).toBe(1);
    user.next(null);
    expect(sessionStorage.getItem(SHARE_REVOKES_KEY)).toBeNull();

    await failed(start());
    expect(sessionStorage.getItem(SHARE_REVOKES_KEY)).toContain('T1');
    expect(shown(start(8))).toEqual([]);
    expect(sessionStorage.getItem(SHARE_REVOKES_KEY)).toBeNull();
  });

  it('kaputter Speicher stört nicht', () => {
    for (const raw of ['x', '{}', '[null,{"token":5}]']) {
      sessionStorage.setItem(SHARE_REVOKES_KEY, raw);
      expect(shown(start())).toEqual([]);
    }
  });

  it('lässt sich schließen, aber nicht, solange die Wiederholung läuft', async () => {
    const s = start();
    await failed(s);
    const again = s.retry(s.shown()[0]);
    s.dismiss('T1');
    expect(shown(s)).toEqual([['T1', true]]);
    await answer('DELETE', 500); await again;
    expect(shown(s)).toEqual([['T1', false]]);
    s.dismiss('T1');
    expect([shown(s), sessionStorage.getItem(SHARE_REVOKES_KEY)]).toEqual([[], null]);
  });
});
