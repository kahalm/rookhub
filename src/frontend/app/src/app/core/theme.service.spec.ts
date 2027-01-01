import { ThemeService } from './theme.service';
import { sharedCookieDomain } from './partner-site';
import { isEinkActive, setEinkActive } from './eink';

const KEY = 'rookhub_app_theme';
const COOKIE = 'rookhub_theme';

function clearSharedCookie(): void {
  document.cookie = `${COOKIE}=; path=/; max-age=0`;
  const domain = sharedCookieDomain();
  if (domain) document.cookie = `${COOKIE}=; domain=${domain}; path=/; max-age=0`;
}

describe('ThemeService', () => {
  // Jeder hier frei erzeugte Dienst wird am Ende abgebaut — er hinge sonst am E-Ink- und Medien-Strom.
  let made: ThemeService[] = [];
  const make = (): ThemeService => { const svc = new ThemeService(); made.push(svc); return svc; };

  beforeEach(() => clearSharedCookie());

  afterEach(() => {
    made.forEach(svc => svc.ngOnDestroy());
    made = [];
    localStorage.removeItem(KEY);
    clearSharedCookie();
    document.documentElement.classList.remove('dark-theme');
  });

  it('verwendet Dark als Default, wenn nichts gespeichert ist', () => {
    localStorage.removeItem(KEY);
    const svc = make();
    expect(svc.preference).toBe('dark');
    expect(svc.isDark).toBeTrue();
    expect(document.documentElement.classList.contains('dark-theme')).toBeTrue();
  });

  it('eine gespeicherte Wahl hat Vorrang vor dem Default', () => {
    localStorage.setItem(KEY, 'light');
    const svc = make();
    expect(svc.preference).toBe('light');
    expect(svc.isDark).toBeFalse();
  });

  it('ignoriert einen ungültigen gespeicherten Wert (Fallback Dark)', () => {
    localStorage.setItem(KEY, 'banana');
    const svc = make();
    expect(svc.preference).toBe('dark');
  });

  it('setPreference persistiert und schaltet die dark-theme-Klasse', () => {
    const svc = make();
    svc.setPreference('light');
    expect(localStorage.getItem(KEY)).toBe('light');
    expect(document.documentElement.classList.contains('dark-theme')).toBeFalse();

    svc.setPreference('dark');
    expect(document.documentElement.classList.contains('dark-theme')).toBeTrue();
  });

  it('Abbau räumt auf: Klasse weg, und ein späterer E-Ink-Wechsel setzt sie nicht wieder (kein Leck zwischen Specs)', () => {
    const svc = make();
    svc.setPreference('dark');
    expect(document.documentElement.classList.contains('dark-theme')).toBeTrue();
    svc.ngOnDestroy();
    expect(document.documentElement.classList.contains('dark-theme')).toBeFalse();
    const einkBefore = isEinkActive();
    try {
      setEinkActive(true);
      setEinkActive(false);
      expect(document.documentElement.classList.contains('dark-theme')).toBeFalse();
    } finally { setEinkActive(einkBefore); }
  });

  it('toggle durchläuft system → light → dark → system', () => {
    const svc = make();
    svc.setPreference('system');
    svc.toggle();
    expect(svc.preference).toBe('light');
    svc.toggle();
    expect(svc.preference).toBe('dark');
    svc.toggle();
    expect(svc.preference).toBe('system');
  });

  // --- geteilt zwischen RookHub und der Turnierseite -------------------------
  // Beide liegen auf eigenen Origins und teilen den localStorage NICHT. Der Modus wandert
  // deshalb zusaetzlich als Cookie auf der gemeinsamen Elterndomaene.

  it('nimmt den Modus aus dem geteilten Cookie', () => {
    document.cookie = `${COOKIE}=light; path=/`;
    expect(make().preference).toBe('light');
  });

  it('das Cookie sticht den geraetelokalen Wert — es ist die juengere Wahl', () => {
    localStorage.setItem(KEY, 'dark');
    document.cookie = `${COOKIE}=light; path=/`;
    expect(make().preference).toBe('light');
  });

  it('ignoriert einen unsinnigen Cookie-Wert', () => {
    document.cookie = `${COOKIE}=neon; path=/`;
    localStorage.setItem(KEY, 'light');
    expect(make().preference).toBe('light');
  });

  it('schreibt eine Aenderung auch ins geteilte Cookie', () => {
    make().setPreference('light');
    // Auf einem Host ohne gemeinsame Elterndomaene (karma laeuft auf localhost) wird bewusst
    // KEIN Cookie gesetzt, statt still ins Leere zu schreiben.
    if (sharedCookieDomain()) expect(document.cookie).toContain(`${COOKIE}=light`);
    expect(localStorage.getItem(KEY)).toBe('light');
  });
});

describe('sharedCookieDomain', () => {
  it('nennt die gemeinsame Elterndomaene beider Seiten', () => {
    expect(sharedCookieDomain('rookhub-dev.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(sharedCookieDomain('turnier.oberschmid.homes')).toBe('.oberschmid.homes');
    expect(sharedCookieDomain('kid.rookhub.org')).toBe('.rookhub.org');
  });

  it('gibt nichts zurueck, wo es keinen gemeinsamen Elternteil gibt', () => {
    expect(sharedCookieDomain('localhost')).toBeNull();
    expect(sharedCookieDomain('10.24.13.6')).toBeNull();
    expect(sharedCookieDomain('fremde-seite.example.com')).toBeNull();
  });
});
