import {
  LEGACY_SITE_URL, ORG_SITE_URLS, PUBLIC_SITE_URL, accountHomeUrl, clubHubUrl, crossSiteKey, crossSiteUrl, familyHost, isProdSite, leagueHubUrl,
  movedSiteUrl, partnerSiteUrl, publicOrigin, rememberRookHubHome, rookHubUrlForLeagueHub, sharedCookieDomain, siteKindOf, surfaceOf,
  tournamentSiteUrl,
} from './partner-site';
import { LANDING_SITE_URL } from '../features/landing/landing-content';

/**
 * Die Turnierseite heisst auf Prod `tournament`, auf Dev weiter `turnier-dev` — und ein alter
 * `turnier`-Link soll nicht ins Leere laufen. Erkannt werden muss also jede Schreibweise, und der
 * SPRUNG muss je Umgebung die richtige treffen.
 */
describe('partner-site', () => {
  beforeEach(() => sessionStorage.removeItem('rookhub_home_legacy'));
  afterEach(() => sessionStorage.removeItem('rookhub_home_legacy'));

  describe('zwei Adressen von RookHub (rookhub.org + alte Adresse, 1.189.0)', () => {
    it('Hauptadresse ist überall dieselbe', () => {
      expect(PUBLIC_SITE_URL).toBe(LANDING_SITE_URL);
      expect(PUBLIC_SITE_URL).toBe('https://rookhub.org');
    });

    it('Schalter aus: beide Adressen kennen dieselben alten Schwesterseiten — rookhub.org rät nicht tournament.org', () => {
      for (const host of ['rookhub.org', 'www.rookhub.org', 'rookhub.oberschmid.homes']) {
        expect(siteKindOf(host)).withContext(host).toBe('rookhub');
        expect(partnerSiteUrl(host, 'https:', false)).withContext(host).toBe('https://tournament.oberschmid.homes');
        expect(leagueHubUrl(host, 'https:', false)).withContext(host).toBe('https://leaguehub.oberschmid.homes');
        expect(clubHubUrl(host, 'https:', false)).withContext(host).toBe('https://clubhub.oberschmid.homes');
        expect(accountHomeUrl(host, 'https:')).withContext(host).toBeNull();
      }
    });

    it('rookhub.org und seine Schwesterseiten teilen .rookhub.org (nie „.org“)', () => {
      for (const host of ['rookhub.org', 'tournament.rookhub.org', 'league.rookhub.org', 'kid.rookhub.org', 'club.rookhub.org'])
        expect(sharedCookieDomain(host)).withContext(host).toBe('.rookhub.org');
      for (const host of ['www.rookhub.org', 'rct.rookhub.org', 'club.example.com', 'league.rookhub.org.evil.example'])
        expect(sharedCookieDomain(host)).withContext(host).toBeNull();
      expect(sharedCookieDomain('rookhub.oberschmid.homes')).toBe('.oberschmid.homes');
    });

    it('Teilen-Links tragen auf der alten Adresse die neue; Dev und lokale Adressen bleiben', () => {
      expect(publicOrigin('https://rookhub.oberschmid.homes')).toBe('https://rookhub.org');
      expect(publicOrigin('https://www.rookhub.org')).toBe('https://rookhub.org');
      for (const own of ['https://rookhub.org', 'https://rookhub-dev.oberschmid.homes', 'http://localhost:4200', 'https://league.rookhub.org'])
        for (const live of [false, true]) expect(publicOrigin(own, live)).toBe(own);
    });

    it('wer von der alten Adresse kam (installierte App), kommt dorthin zurück', () => {
      rememberRookHubHome(LEGACY_SITE_URL + '/');
      expect(partnerSiteUrl('tournament.oberschmid.homes', 'https:')).toBe(LEGACY_SITE_URL);
      expect(accountHomeUrl('kidhub.oberschmid.homes', 'https:')).toBe(LEGACY_SITE_URL);
      rememberRookHubHome('https://lichess.org/');
      expect(partnerSiteUrl('tournament.oberschmid.homes', 'https:')).toBe(LEGACY_SITE_URL);
      rememberRookHubHome(PUBLIC_SITE_URL + '/');
      expect(partnerSiteUrl('tournament.oberschmid.homes', 'https:')).toBe(PUBLIC_SITE_URL);
    });

    it('Domainwechsel nur aus der festen Liste', () => {
      expect(crossSiteKey('https://rookhub.org', 'https://leaguehub.oberschmid.homes')).toBe('org');
      expect(crossSiteKey('https://leaguehub.oberschmid.homes', 'https://rookhub.org')).toBe('leaguehub');
      expect(crossSiteKey('https://rookhub.oberschmid.homes', 'https://leaguehub.oberschmid.homes')).toBeNull();
      expect(crossSiteKey('https://rookhub.org', 'https://evil.example')).toBeNull();
      expect(crossSiteUrl('org')).toBe('https://rookhub.org');
      for (const bad of ['https://evil.example', 'constructor', '__proto__', '', null]) expect(crossSiteUrl(bad)).toBeNull();
    });
  });

  describe('Schwesterseiten unter rookhub.org (Schalter ORG_SISTERS_LIVE)', () => {
    const NEW = ['tournament', 'league', 'kid', 'club'].map(l => l + '.rookhub.org');
    const PAIRS = [
      ['https://tournament.oberschmid.homes', 'https://tournament.rookhub.org'],
      ['https://turnier.oberschmid.homes', 'https://tournament.rookhub.org'],
      ['https://leaguehub.oberschmid.homes', 'https://league.rookhub.org'],
      ['https://kidhub.oberschmid.homes', 'https://kid.rookhub.org'],
      ['https://clubhub.oberschmid.homes', 'https://club.rookhub.org'],
    ];

    it('erkennt die neuen Hosts immer, die kurzen Namen nur unter rookhub.org', () => {
      expect(NEW.map(h => surfaceOf(h))).toEqual(['turnier', 'leaguehub', 'kidhub', 'clubhub']);
      expect(NEW.map(h => siteKindOf(h))).toEqual(['turnier', null, null, null]);
      for (const host of ['club.example.com', 'kid.example.com', 'league.oberschmid.homes', 'league.rookhub.org.evil.example',
        'rct.rookhub.org', 'turnier.rookhub.org', 'leaguehub.rookhub.org', 'rookhub-dev.rookhub.org']) {
        expect(surfaceOf(host)).withContext(host).toBeNull();
        expect(familyHost(host)).withContext(host).toBe(host);
        for (const live of [false, true]) {
          expect(partnerSiteUrl(host, 'https:', live)).withContext(host).toBeNull();
          expect(leagueHubUrl(host, 'https:', live)).withContext(host).toBeNull();
          expect(clubHubUrl(host, 'https:', live)).withContext(host).toBeNull();
        }
        expect(accountHomeUrl(host, 'https:')).withContext(host).toBeNull();
      }
    });

    it('von jeder neuen Adresse führt der Rückweg nach rookhub.org, auch mit altem Merker und in beiden Stellungen', () => {
      rememberRookHubHome(LEGACY_SITE_URL + '/');
      for (const host of NEW) expect(accountHomeUrl(host, 'https:')).withContext(host).toBe('https://rookhub.org');
      expect(rookHubUrlForLeagueHub('league.rookhub.org', 'https:')).toBe('https://rookhub.org');
      for (const live of [false, true])
        expect(partnerSiteUrl('tournament.rookhub.org', 'https:', live)).toBe('https://rookhub.org');
      expect(leagueHubUrl('league.rookhub.org', 'https:', true)).toBeNull();
    });

    it('Schalter an: rookhub.org springt auf die neuen, die alte Adresse (installierte App) weiter auf die alten', () => {
      expect(partnerSiteUrl('rookhub.org', 'https:', true)).toBe('https://tournament.rookhub.org');
      expect(leagueHubUrl('rookhub.org', 'https:', true)).toBe('https://league.rookhub.org');
      expect(clubHubUrl('rookhub.org', 'https:', true)).toBe('https://club.rookhub.org');
      expect(partnerSiteUrl('rookhub.oberschmid.homes', 'https:', true)).toBe('https://tournament.oberschmid.homes');
      expect(leagueHubUrl('rookhub.oberschmid.homes', 'https:', true)).toBe('https://leaguehub.oberschmid.homes');
      expect(clubHubUrl('rookhub.oberschmid.homes', 'https:', true)).toBe('https://clubhub.oberschmid.homes');
    });

    it('Schalter an: Dev und der Rückweg der alten Schwesterseiten bleiben', () => {
      expect(partnerSiteUrl('rookhub-dev.oberschmid.homes', 'https:', true)).toBe('https://turnier-dev.oberschmid.homes');
      expect(leagueHubUrl('rookhub-dev.oberschmid.homes', 'https:', true)).toBe('https://leaguehub-dev.oberschmid.homes');
      expect(clubHubUrl('rookhub-dev.oberschmid.homes', 'https:', true)).toBe('https://clubhub-dev.oberschmid.homes');
      expect(partnerSiteUrl('tournament.oberschmid.homes', 'https:', true)).toBe('https://rookhub.org');
      rememberRookHubHome(LEGACY_SITE_URL + '/');
      expect(partnerSiteUrl('tournament.oberschmid.homes', 'https:', true)).toBe(LEGACY_SITE_URL);
    });

    it('Umzug und Teilen-Links: alte Schwesteradressen erst mit dem Schalter, RookHub immer', () => {
      for (const [old, moved] of PAIRS) {
        expect(movedSiteUrl(old, false)).withContext(old).toBeNull();
        expect(publicOrigin(old, false)).withContext(old).toBe(old);
        expect(movedSiteUrl(old, true)).withContext(old).toBe(moved);
        expect(publicOrigin(old, true)).withContext(old).toBe(moved);
        expect(Object.values(ORG_SITE_URLS)).toContain(moved);
      }
      for (const live of [false, true]) {
        expect(movedSiteUrl(LEGACY_SITE_URL, live)).toBe(PUBLIC_SITE_URL);
        for (const own of ['https://rookhub.org', 'https://league.rookhub.org', 'https://leaguehub-dev.oberschmid.homes', 'http://localhost:4200'])
          expect(movedSiteUrl(own, live)).withContext(own).toBeNull();
      }
    });

    it('öffentliche Seiten verlinken die Turnierseite nach dem Schalter, auf der alten Adresse die alte', () => {
      expect(tournamentSiteUrl('rookhub.org', false)).toBe('https://tournament.oberschmid.homes');
      expect(tournamentSiteUrl('rookhub.org', true)).toBe('https://tournament.rookhub.org');
      expect(tournamentSiteUrl('rookhub-dev.oberschmid.homes', true)).toBe('https://tournament.rookhub.org');
      expect(tournamentSiteUrl('rookhub.oberschmid.homes', true)).toBe('https://tournament.oberschmid.homes');
    });

    it('Domainwechsel nach registrierbarer Domain: innerhalb *.rookhub.org keiner, sonst in beide Richtungen', () => {
      const org = Object.values(ORG_SITE_URLS), old = [LEGACY_SITE_URL, ...PAIRS.map(x => x[0])];
      for (const a of org) {
        for (const b of org) expect(crossSiteKey(a, b)).withContext(a + ' → ' + b).toBeNull();
        for (const b of old) {
          expect(crossSiteUrl(crossSiteKey(a, b))).withContext(a + ' → ' + b).toBe(a);
          expect(crossSiteUrl(crossSiteKey(b, a))).withContext(b + ' → ' + a).toBe(b);
        }
        expect(isProdSite(a)).toBeTrue();
      }
      // Impersonation: auch innerhalb von rookhub.org mit Pruefwert, nie auf sich selbst, innerhalb der alten Domain nicht.
      for (const a of org) for (const b of org)
        expect(crossSiteUrl(crossSiteKey(a, b, true))).withContext('imp ' + a + ' → ' + b).toBe(a === b ? null : a);
      expect(crossSiteKey(LEGACY_SITE_URL, PAIRS[0][0], true)).toBeNull();
      for (const a of old) for (const b of old) expect(crossSiteKey(a, b)).withContext(a + ' → ' + b).toBeNull();
      for (const key of ['tournament-org', 'league-org', 'kid-org', 'club-org']) expect(crossSiteUrl(key)).toMatch(/^https:\/\/[a-z]+\.rookhub\.org$/);
      for (const bad of ['https://league.rookhub.org.evil.example', 'https://rct.rookhub.org', 'http://league.rookhub.org']) {
        expect(crossSiteKey(LEGACY_SITE_URL, bad)).withContext(bad).toBeNull();
        expect(crossSiteKey(bad, LEGACY_SITE_URL)).withContext(bad).toBeNull();
        expect(isProdSite(bad)).withContext(bad).toBeFalse();
      }
    });
  });

  it('erkennt beide Seiten in allen Schreibweisen', () => {
    expect(siteKindOf('rookhub.oberschmid.homes')).toBe('rookhub');
    expect(siteKindOf('rookhub-dev.oberschmid.homes')).toBe('rookhub');
    expect(siteKindOf('tournament.oberschmid.homes')).toBe('turnier');
    expect(siteKindOf('turnier.oberschmid.homes')).toBe('turnier');
    expect(siteKindOf('turnier-dev.oberschmid.homes')).toBe('turnier');
    expect(siteKindOf('localhost')).toBeNull();
    expect(siteKindOf('10.24.13.6')).toBeNull();
  });

  it('springt je Umgebung auf die richtige Schwesterseite', () => {
    expect(partnerSiteUrl('rookhub.oberschmid.homes', 'https:'))
      .toBe('https://tournament.oberschmid.homes');
    expect(partnerSiteUrl('tournament.oberschmid.homes', 'https:'))
      .toBe('https://rookhub.org');
    expect(partnerSiteUrl('rookhub-dev.oberschmid.homes', 'https:'))
      .toBe('https://turnier-dev.oberschmid.homes');
    expect(partnerSiteUrl('turnier-dev.oberschmid.homes', 'https:'))
      .toBe('https://rookhub-dev.oberschmid.homes');
  });

  it('ClubHub gehört zu RookHub derselben Umgebung — sonst gibt es keins', () => {
    expect(clubHubUrl('rookhub-dev.oberschmid.homes', 'https:')).toBe('https://clubhub-dev.oberschmid.homes');
    expect(clubHubUrl('clubhub.oberschmid.homes', 'https:')).toBeNull();
    expect(clubHubUrl('localhost', 'http:')).toBeNull();
  });

  it('LeagueHub gehört zu RookHub derselben Umgebung — sonst gibt es keins', () => {
    expect(leagueHubUrl('rookhub.oberschmid.homes', 'https:')).toBe('https://leaguehub.oberschmid.homes');
    expect(leagueHubUrl('rookhub-dev.oberschmid.homes', 'https:')).toBe('https://leaguehub-dev.oberschmid.homes');
    expect(leagueHubUrl('tournament.oberschmid.homes', 'https:')).toBeNull();
    expect(leagueHubUrl('localhost', 'http:')).toBeNull();
    expect(rookHubUrlForLeagueHub('leaguehub.oberschmid.homes', 'https:')).toBe('https://rookhub.org');
    expect(rookHubUrlForLeagueHub('leaguehub-dev.oberschmid.homes', 'https:')).toBe('https://rookhub-dev.oberschmid.homes');
    expect(rookHubUrlForLeagueHub('rookhub.oberschmid.homes', 'https:')).toBeNull();
  });

  it('kennt zu jeder Oberfläche das RookHub derselben Umgebung — dort wird das Konto gelöscht (UX-023)', () => {
    for (const [host, home] of [
      ['kidhub.oberschmid.homes', 'https://rookhub.org'],
      ['kidhub-dev.oberschmid.homes', 'https://rookhub-dev.oberschmid.homes'],
      ['leaguehub.oberschmid.homes', 'https://rookhub.org'],
      ['leaguehub-dev.oberschmid.homes', 'https://rookhub-dev.oberschmid.homes'],
      ['clubhub.oberschmid.homes', 'https://rookhub.org'],
      ['clubhub-dev.oberschmid.homes', 'https://rookhub-dev.oberschmid.homes'],
      ['tournament.oberschmid.homes', 'https://rookhub.org'],
      ['turnier-dev.oberschmid.homes', 'https://rookhub-dev.oberschmid.homes'],
    ]) {
      expect(accountHomeUrl(host, 'https:')).withContext(host).toBe(home);
    }
    // RookHub selbst und Adressen ohne Familie: kein Link statt einer geratenen Adresse.
    expect(accountHomeUrl('rookhub.oberschmid.homes', 'https:')).toBeNull();
    expect(accountHomeUrl('localhost', 'http:')).toBeNull();
    expect(accountHomeUrl('10.24.13.6', 'http:')).toBeNull();
  });

  it('bietet ohne gemeinsame Elterndomaene keinen Sprung und kein Cookie', () => {
    expect(partnerSiteUrl('localhost', 'http:')).toBeNull();
    expect(sharedCookieDomain('localhost')).toBeNull();
    expect(sharedCookieDomain('tournament.oberschmid.homes')).toBe('.oberschmid.homes');
  });

  it('KidHub teilt die Anzeige-Einstellungen, ist aber keine Partnerseite', () => {
    expect(sharedCookieDomain('kidhub.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(sharedCookieDomain('kidhub-dev.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(siteKindOf('kidhub.oberschmid.homes')).toBeNull();
    expect(partnerSiteUrl('kidhub.oberschmid.homes', 'https:')).toBeNull();
    // LeagueHub genauso: teilt Sprache/Design, ist aber keine Partnerseite (kein Sprung)
    expect(sharedCookieDomain('leaguehub.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(sharedCookieDomain('leaguehub-dev.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(sharedCookieDomain('clubhub.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(sharedCookieDomain('clubhub-dev.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(siteKindOf('clubhub.oberschmid.homes')).toBeNull();
    expect(siteKindOf('leaguehub.oberschmid.homes')).toBeNull();
    expect(partnerSiteUrl('leaguehub.oberschmid.homes', 'https:')).toBeNull();
  });
});
