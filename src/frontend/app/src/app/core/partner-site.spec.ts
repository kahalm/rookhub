import {
  LEGACY_SITE_URL, PUBLIC_SITE_URL, accountHomeUrl, clubHubUrl, crossSiteKey, crossSiteUrl, leagueHubUrl, partnerSiteUrl, publicOrigin,
  rememberRookHubHome, rookHubUrlForLeagueHub, sharedCookieDomain, siteKindOf,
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

    it('beide Adressen kennen dieselben Schwesterseiten — rookhub.org rät nicht tournament.org', () => {
      for (const host of ['rookhub.org', 'www.rookhub.org', 'rookhub.oberschmid.homes']) {
        expect(siteKindOf(host)).withContext(host).toBe('rookhub');
        expect(partnerSiteUrl(host, 'https:')).withContext(host).toBe('https://tournament.oberschmid.homes');
        expect(leagueHubUrl(host, 'https:')).withContext(host).toBe('https://leaguehub.oberschmid.homes');
        expect(clubHubUrl(host, 'https:')).withContext(host).toBe('https://clubhub.oberschmid.homes');
        expect(accountHomeUrl(host, 'https:')).withContext(host).toBeNull();
      }
    });

    it('auf rookhub.org gibt es keine geteilte Cookie-Domain (nie „.org“)', () => {
      expect(sharedCookieDomain('rookhub.org')).toBeNull();
      expect(sharedCookieDomain('rookhub.oberschmid.homes')).toBe('.oberschmid.homes');
    });

    it('Teilen-Links tragen auf der alten Adresse die neue; Dev und lokale Adressen bleiben', () => {
      expect(publicOrigin('https://rookhub.oberschmid.homes')).toBe('https://rookhub.org');
      expect(publicOrigin('https://www.rookhub.org')).toBe('https://rookhub.org');
      for (const own of ['https://rookhub.org', 'https://rookhub-dev.oberschmid.homes', 'http://localhost:4200', 'https://leaguehub.oberschmid.homes'])
        expect(publicOrigin(own)).toBe(own);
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
