import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { SnackbarService } from '@rh/core/snackbar.service';
import { TurnierProfileComponent } from './turnier-profile.component';

/**
 * Die Profilseite der Turnierseite. Sie geht ueber denselben Endpunkt wie RookHub, pflegt aber
 * nur das, was hier gebraucht wird — der Name vor allem: der Turnierverlauf sucht auf
 * chess-results ueber den NAMEN, ohne Nachnamen gibt es keinen Verlauf.
 */
describe('TurnierProfileComponent', () => {
  let fixture: ComponentFixture<TurnierProfileComponent>;
  let component: TurnierProfileComponent;
  let http: HttpTestingController;

  /**
   * Als FUNKTION und nicht als geteilte Konstante: die Komponente uebernimmt das Antwortobjekt
   * unveraendert, und ein Test, der darin etwas aendert, faerbte sonst auf die uebrigen ab —
   * genau so gesehen.
   */
  const loaded = () => ({
    username: 'patrik', email: 'p@example.at', firstName: 'Patrik', lastName: 'Oberschmid',
    displayName: null, fideId: '1693034', chessResultsId: '144749',
  });

  function setup(profile: object = loaded()) {
    TestBed.configureTestingModule({
      imports: [TurnierProfileComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        // Der Link „Konto loeschen" ist ein routerLink (Codereview UX-079).
        provideRouter([]),
        // Kein Rest aus anderen Specs im localStorage soll hier eine Impersonation vortaeuschen.
        { provide: AuthService, useValue: { isImpersonating: false } },
      ],
    });
    fixture = TestBed.createComponent(TurnierProfileComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/profile').flush(profile);
    fixture.detectChanges();
  }

  afterEach(() => TestBed.resetTestingModule());

  /**
   * Codereview UX-079: Passwort und Loeschen gibt es nur in RookHubs Profil — die Seite sagte das
   * nirgends, ein reiner Turnierseiten-Nutzer fand beides nicht.
   */
  it('zeigt den Weg zu Passwort und Konto-Löschung', () => {
    setup();
    const card = (fixture.nativeElement as HTMLElement).querySelector('.account');

    expect(card).withContext('Karte „Konto" fehlt').not.toBeNull();
    expect(card!.querySelector('trn-rookhub-link')?.getAttribute('path')).toBe('profile');
    expect(card!.querySelector('a.delete-link')?.getAttribute('href')).toBe('/account-deletion');
  });

  it('stellt Passwort (Umriss) und Konto loeschen (roter Text-Knopf) mittig in eine Zeile (UI-Sweep t-profile-links)', () => {
    setup();
    const links = (fixture.nativeElement as HTMLElement).querySelector('.account-links') as HTMLElement;
    expect(getComputedStyle(links).justifyContent).toBe('center');
    expect(getComputedStyle(links).alignItems).toBe('center');
    const del = links.querySelector('a.delete-link') as HTMLElement;
    expect(del.classList).toContain('mat-mdc-button');
    const probe = document.createElement('span');
    probe.style.color = 'var(--rh-error)';
    links.appendChild(probe);
    expect(getComputedStyle(del).color).toBe(getComputedStyle(probe).color);
    probe.remove();
  });

  it('zeigt den Weg auch, wenn das Profil nicht geladen werden konnte', () => {
    TestBed.configureTestingModule({
      imports: [TurnierProfileComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AuthService, useValue: { isImpersonating: false } },
      ],
    });
    fixture = TestBed.createComponent(TurnierProfileComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/profile').flush(null, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.account a.delete-link')).not.toBeNull();
  });

  it('lädt das Profil und rendert die sechs pflegbaren Felder', () => {
    setup();

    expect(component.loading()).toBeFalse();
    expect(component.profile()?.lastName).toBe('Oberschmid');
    // Vorname, Nachname, Anzeigename, E-Mail, FIDE-ID, chess-results-ID.
    expect(fixture.nativeElement.querySelectorAll('input').length).toBe(6);
  });

  /**
   * Neben der Ueberschrift steht EIN Hilfe-Icon mit beiden Texten (Name + Kennungen), nicht
   * zwei gleiche ?-Icons nebeneinander: die sind nicht unterscheidbar, und auf dem Handy trifft
   * man zufaellig eines und sieht nur die halbe Erklaerung. Ohne geladene Uebersetzungen liefert
   * die Pipe den Schluessel selbst — daran laesst sich pruefen, dass beide Teile drin sind.
   */
  it('zeigt Name- und Kennungs-Hilfe in EINEM Hilfe-Icon', () => {
    setup();

    const hints = fixture.nativeElement.querySelectorAll('app-help-hint');
    expect(hints.length).toBe(1);
    const label: string = hints[0].querySelector('button').getAttribute('aria-label');
    expect(label).toContain('turnier.profile.nameHelp');
    expect(label).toContain('turnier.profile.identityHelp');
    expect(label).toContain('\n\n');
  });

  /**
   * Nur die Felder DIESER Seite gehen mit. Ein vollstaendiges Profil-Objekt zurueckzuschicken
   * hiesse, die Einstellungen aus RookHub (Brett, Offline-Speicher, Zugaenge) mit dem Stand von
   * hier zu ueberschreiben — und die kennt diese Seite nicht.
   */
  it('schickt beim Speichern nur die eigenen Felder', () => {
    setup();
    component.profile()!.lastName = 'Neu';

    component.save();

    const req = http.expectOne('/api/profile');
    expect(req.request.method).toBe('PUT');
    expect(Object.keys(req.request.body).sort()).toEqual(
      ['chessResultsId', 'displayName', 'email', 'fideId', 'firstName', 'lastName']);
    expect(req.request.body.lastName).toBe('Neu');
    req.flush({ ...loaded(), lastName: 'Neu' });

    expect(component.saving()).toBeFalse();
    http.verify();
  });

  /**
   * Eine geleerte E-Mail heisst „entfernen" und muss als LEERER String gehen — `null` bedeutet
   * fuer den Server „unveraendert lassen".
   */
  it('schickt eine geleerte E-Mail als leeren String', () => {
    setup();
    component.profile()!.email = null;
    component.currentPassword.set('Secret123!');   // Entfernen ist ein Wechsel des Reset-Ankers

    component.save();

    const body = http.expectOne('/api/profile').request.body;
    expect(body.email).toBe('');
    expect(body.currentPassword).toBe('Secret123!');
  });

  /**
   * Die E-Mail ist der Reset-Anker: der Server verlangt fuer einen WECHSEL das aktuelle Passwort
   * (sonst 403). Ohne Feld und eigene Meldung liess sie sich auf dieser Seite gar nicht mehr
   * aendern — das Speichern scheiterte stumm mit „Konnte nicht gespeichert werden".
   */
  describe('E-Mail-Wechsel', () => {
    const passwordInput = (): HTMLInputElement | null =>
      fixture.nativeElement.querySelector('input[name="currentPassword"]');

    /**
     * Ueber das DOM tippen, nicht das Modell direkt aendern: die Seite ist OnPush (Angular-22-
     * Vorgabe), erst das Eingabe-Ereignis markiert die Ansicht — genau wie beim Nutzer.
     */
    async function typeInto(name: string, value: string): Promise<void> {
      await fixture.whenStable();   // ngModel schreibt den geladenen Wert asynchron ins Feld
      const input = fixture.nativeElement.querySelector(`input[name="${name}"]`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    it('zeigt das Passwortfeld erst bei geaenderter Adresse (Schreibweise zaehlt nicht)', async () => {
      setup();
      // type="email" streift Leerzeichen schon im Browser ab; die Schreibweise bleibt.
      await typeInto('email', 'P@Example.AT');
      expect(component.profile()!.email).toBe('P@Example.AT');
      expect(passwordInput()).toBeNull();

      await typeInto('email', 'neu@example.at');
      expect(passwordInput()).withContext('Passwortfeld').toBeTruthy();
      expect(fixture.nativeElement.querySelectorAll('input').length).toBe(7);
    });

    it('schickt das eingetippte Passwort mit und merkt sich danach die neue Adresse', async () => {
      setup();
      await typeInto('email', 'neu@example.at');
      await typeInto('currentPassword', 'Secret123!');
      expect(component.currentPassword()).withContext('Zwei-Wege-Bindung ueber das Formular').toBe('Secret123!');

      component.save();

      const req = http.expectOne('/api/profile');
      expect(req.request.body.email).toBe('neu@example.at');
      expect(req.request.body.currentPassword).toBe('Secret123!');
      req.flush({ ...loaded(), email: 'neu@example.at' });
      fixture.detectChanges();

      expect(component.savedEmail()).toBe('neu@example.at');
      expect(component.currentPassword()).toBe('');
      expect(passwordInput()).withContext('gespeichert = kein Wechsel mehr').toBeNull();
    });

    it('schickt einen Wechsel ohne Passwort gar nicht erst ab', () => {
      setup();
      const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
      component.profile()!.email = 'neu@example.at';

      component.save();

      http.expectNone('/api/profile');
      expect(warn).toHaveBeenCalledWith('profile.emailPasswordRequired');
      expect(component.saving()).toBeFalse();
    });

    it('meldet eine 403 beim Wechsel als falsches Passwort und leert das Feld', () => {
      setup();
      const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
      component.profile()!.email = 'neu@example.at';
      component.currentPassword.set('falsch');

      component.save();
      http.expectOne('/api/profile').flush(
        { message: 'Current password is incorrect.' }, { status: 403, statusText: 'Forbidden' });

      expect(warn).toHaveBeenCalledWith('profile.emailPasswordWrong');
      expect(component.currentPassword()).toBe('');
      expect(component.savedEmail()).toBe('p@example.at');
      expect(component.saving()).toBeFalse();
    });
  });

  it('bleibt bedienbar, wenn das Speichern scheitert', () => {
    setup();

    component.save();
    http.expectOne('/api/profile').flush({ message: 'nope' }, { status: 500, statusText: 'Error' });

    expect(component.saving()).toBeFalse();
    expect(component.profile()).not.toBeNull();
  });

  // d3-t-turnier-profil-darstellung-karte-fehlt: Thema, E-Ink und UI-Größe (DESIGN 3.6/3.7) als erste Karte — dieselbe
  // RookHub-Komponente, auch beim Ladefehler.
  it('Darstellung (app-theme-card) ist die erste Karte nach dem Titel — geladen und beim Ladefehler', () => {
    setup();
    const page = (fixture.nativeElement as HTMLElement).querySelector('.page')!;
    const first = page.querySelector(':scope > h1')!.nextElementSibling!;
    expect(first.querySelector('app-theme-card')).withContext('erste Karte').not.toBeNull();
    expect(first.querySelector('.eink-toggle')).withContext('E-Ink-Schalter').not.toBeNull();
    expect(first.querySelector('.ui-scale-toggle')).withContext('UI-Größe').not.toBeNull();
    expect(page.querySelectorAll('app-theme-card').length).toBe(1);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [TurnierProfileComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AuthService, useValue: { isImpersonating: false } },
      ],
    });
    fixture = TestBed.createComponent(TurnierProfileComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/profile').flush(null, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    const failedPage = (fixture.nativeElement as HTMLElement).querySelector('.page')!;
    expect(failedPage.querySelector(':scope > h1')!.nextElementSibling!.querySelector('app-theme-card')).not.toBeNull();
  });

  /** Mit Wiederholen-Knopf (common.retry) — ohne Knopf blieb nur Neuladen, in der PWA unsichtbar (UX-074). */
  it('meldet einen Ladefehler mit Wiederholen-Knopf statt eine leere Seite zu zeigen', () => {
    TestBed.configureTestingModule({
      imports: [TurnierProfileComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        // Der Link „Konto loeschen" ist ein routerLink (Codereview UX-079).
        provideRouter([]),
        // Kein Rest aus anderen Specs im localStorage soll hier eine Impersonation vortaeuschen.
        { provide: AuthService, useValue: { isImpersonating: false } },
      ],
    });
    fixture = TestBed.createComponent(TurnierProfileComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/profile').flush(null, { status: 500, statusText: 'Error' });
    fixture.detectChanges();

    expect(component.loading()).toBeFalse();
    expect(component.profile()).toBeNull();
    const card = (fixture.nativeElement as HTMLElement).querySelector('.failed');
    expect(card?.textContent).toContain('turnier.profile.loadError');
    expect(card?.querySelector('app-load-error .cause')?.textContent).toContain('common.loadCause.status');

    const retry = card!.querySelector<HTMLButtonElement>('button');
    expect(retry).withContext('Wiederholen-Knopf fehlt').toBeTruthy();
    expect(retry!.textContent).toContain('common.retry');
    retry!.click();
    http.expectOne('/api/profile').flush(loaded());
    fixture.detectChanges();

    expect(component.profile()?.lastName).toBe('Oberschmid');
    expect((fixture.nativeElement as HTMLElement).querySelector('.failed')).toBeNull();
    http.verify();
  });

  // d16-t-profil-kartentitel-zwei-farben
  it('alle Kartentitel haben dieselbe Farbe, auch der der geteilten Darstellungskarte', () => {
    setup();
    const titles = [...(fixture.nativeElement as HTMLElement).querySelectorAll('mat-card :is(h2, h4)')];
    expect(titles.length).toBe(3);
    expect(new Set(titles.map(t => getComputedStyle(t).color)).size).toBe(1);
  });

  // d5-t-profil-karte-name-email-ids: die Karte heißt nicht mehr nur „Name und E-Mail" — sie trägt auch FIDE- und
  // ChessResults-ID (daran hängt „Meine Turniere"); der Titel nennt sie mit.
  it('Kartentitel turnier.profile.person nennt Name, E-Mail und die Spieler-IDs', async () => {
    const want: Record<string, string> = {
      de: 'Name, E-Mail und Spieler-IDs', en: 'Name, email and player IDs',
      hu: 'Név, e-mail és játékosazonosítók', hr: 'Ime, e-pošta i ID-ovi igrača',
    };
    for (const [lang, text] of Object.entries(want)) {
      let res = await fetch(`/i18n/${lang}.json`);
      if (!res.ok) res = await fetch(`/base/i18n/${lang}.json`);
      expect(res.ok).withContext(`${lang}.json`).toBeTrue();
      const json = await res.json();
      expect(json.turnier.profile.person).withContext(lang).toBe(text);
    }
  });
});
