import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { GeolocationService } from '../../core/geolocation.service';
import { SearchProfileDialogComponent } from './search-profile-dialog.component';
import { SearchProfile } from './tournament-directory.model';
import { setEinkActive } from '@rh/core/eink';
import { contrast, parseColor, resolveColor, setDarkTheme } from '@rh/testing/contrast';

describe('SearchProfileDialogComponent', () => {
  let fixture: ComponentFixture<SearchProfileDialogComponent>;
  let component: SearchProfileDialogComponent;
  let http: HttpTestingController;
  let closed: SearchProfile | null | undefined;

  async function setup(profile: SearchProfileDialogComponent['data']['profile'] = null) {
    closed = undefined;
    await TestBed.configureTestingModule({
      imports: [SearchProfileDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: { profile } },
        { provide: MatDialogRef, useValue: { close: (v: SearchProfile | null) => (closed = v) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SearchProfileDialogComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  afterEach(() => http.verify());

  /**
   * Der Dialog speichert selbst (F6-003): die Eingabe steht im Rumpf der Anfrage, geschlossen
   * wird erst mit dem gespeicherten Profil.
   */
  function expectSave(method: 'POST' | 'PUT' = 'POST', id?: number) {
    const url = id === undefined ? '/api/tournament-search-profiles' : `/api/tournament-search-profiles/${id}`;
    return http.expectOne({ method, url });
  }

  function saved(body: Record<string, unknown>, id = 9): SearchProfile {
    return { ...(body as Omit<SearchProfile, 'id'>), id };
  }

  // UI-Sweep 2026-12-14 (d13-t-suchprofil-dialog-scrollt-waagrecht)
  for (const width of [458, 356]) {
    it(`Umkreis-Regler ragt nicht über die Felder hinaus, kein waagrechtes Scrollen (${width} px)`, async () => {
      await setup();
      const el = fixture.nativeElement as HTMLElement;
      el.style.cssText = `display: block; width: ${width}px`;
      document.body.appendChild(el);
      try {
        await fixture.whenStable();
        const content = el.querySelector('mat-dialog-content') as HTMLElement;
        content.style.padding = '20px 24px';   // bringt sonst der Dialog-Container mit (hier ohne Dialog gerendert)
        expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth);
        const slider = el.querySelector('.radius mat-slider')!.getBoundingClientRect();
        const field = el.querySelector('mat-form-field')!.getBoundingClientRect();
        expect(slider.width).toBeGreaterThan(100);
        expect(slider.right).toBeLessThanOrEqual(field.right);
      } finally { el.remove(); }
    });
  }

  it('Titel beginnt ohne führenden Leerraum (d15-t-dialogtitel-eingerueckt)', async () => {
    await setup();
    expect(fixture.nativeElement.querySelector('h2[mat-dialog-title]').textContent).toMatch(/^\S/);
  });

  it('verweigert das Speichern ohne Namen', async () => {
    await setup();
    component.lat = 47.8;
    component.lon = 13.0;

    component.save();

    expect(closed).toBeUndefined();
    expect(component.error).toBe('tournamentDirectory.profile.errorName');
  });

  it('verweigert das Speichern ohne aufgelösten Ort', async () => {
    // Ein frei getippter Ortsname reicht nicht: der Server braucht Koordinaten, sonst kann
    // die nächtliche Umkreis-Meldung gar nicht rechnen.
    await setup();
    component.name = 'Zuhause';
    component.placeQuery = 'irgendwo';

    component.save();

    expect(closed).toBeUndefined();
    expect(component.error).toBe('tournamentDirectory.profile.errorPlace');
  });

  it('übernimmt Koordinaten aus einem Vorschlag und schliesst mit dem Profil', async () => {
    await setup();
    component.name = 'Zuhause';
    component.choose({ label: '5020 Salzburg (AT)', country: 'AT', postalCode: '5020', lat: 47.8, lon: 13.04 });
    component.radiusKm = 75;
    component.selectedSpeeds = ['Blitz'];

    component.save();

    const req = expectSave();
    expect(req.request.body).toEqual(jasmine.objectContaining({
      name: 'Zuhause', lat: 47.8, lon: 13.04, radiusKm: 75, speeds: ['Blitz'], notifyNew: true,
    }));
    expect(closed).toBeUndefined();
    req.flush(saved(req.request.body));
    expect(closed).toEqual(jasmine.objectContaining({ id: 9, name: 'Zuhause', lat: 47.8 }));
  });

  it('füllt das Formular beim Bearbeiten vor', async () => {
    await setup({
      id: 5, name: 'Ferienhaus', placeQuery: '9500 Villach', lat: 46.6, lon: 13.85, radiusKm: 40,
      federations: [], speeds: ['Rapid'], weekendOnly: true, minPlayers: 10,
      notifyNew: false, sortOrder: 2,
    });

    expect(component.name).toBe('Ferienhaus');
    expect(component.radiusKm).toBe(40);
    expect(component.weekendOnly).toBeTrue();
    expect(component.notifyNew).toBeFalse();

    component.save();
    const req = expectSave('PUT', 5);
    expect(req.request.body).toEqual(jasmine.objectContaining({ name: 'Ferienhaus', sortOrder: 2 }));
    req.flush(saved(req.request.body, 5));
    expect(closed).toEqual(jasmine.objectContaining({ id: 5, name: 'Ferienhaus' }));
  });

  it('fragt erst ab zwei Zeichen nach Ortsvorschlägen', async () => {
    await setup();

    component.onPlaceInput('S');
    http.expectNone(r => r.url === '/api/tournament-directory/places');
    expect(component.suggestions).toEqual([]);
  });

  it('rastet den Umkreis-Schieber in 25-km-Schritten ab 25 km', async () => {
    // 5-km-Schritte waren auf dem Handy nicht zu treffen: 99 Stufen auf ~260 px Spur sind
    // ~2,6 px je Stufe, der Finger sprang um +-20 km. Die Vorgabe 100 muss auf dem Raster liegen.
    await setup();

    const slider: HTMLElement = fixture.nativeElement.querySelector('mat-slider');
    expect(slider.getAttribute('min')).toBe('25');
    expect(slider.getAttribute('max')).toBe('500');
    expect(slider.getAttribute('step')).toBe('25');
    expect(component.radiusKm % 25).toBe(0);
  });

  // d7-t-suchprofil-slider-spur-kaum-sichtbar: unter E-Ink war die Restspur #fafafa auf Weiß
  it('E-Ink: Umkreis-Regler mit schwarz umrandeter Spur, schwarzem Füllteil und weißem Griff mit Rahmen', async () => {
    await setup();
    setEinkActive(true);
    try {
      const host = fixture.nativeElement as HTMLElement;
      const inactive = getComputedStyle(host.querySelector('.radius .mdc-slider__track--inactive')!);
      expect(inactive.opacity).toBe('1');
      expect(inactive.borderTopColor).toBe('rgb(0, 0, 0)');
      expect(inactive.borderTopWidth).toBe('2px');
      expect(inactive.backgroundColor).toBe('rgb(255, 255, 255)');
      const knob = getComputedStyle(host.querySelector('.radius .mdc-slider__thumb-knob')!);
      expect(knob.backgroundColor).toBe('rgb(255, 255, 255)');
      expect(knob.borderTopColor).toBe('rgb(0, 0, 0)');
      expect(getComputedStyle(host.querySelector('.radius mat-slider')!).getPropertyValue('--mat-slider-active-track-color').trim()).toBe('black');
    } finally {
      setEinkActive(false);
    }
    expect(getComputedStyle((fixture.nativeElement as HTMLElement).querySelector('.radius .mdc-slider__track--inactive')!).opacity).toBe('0.65');
  });

  // d14-t-umkreis-regler-spur-dunkel: Materials Restspur hatte auf der dunklen Dialogfläche 1,1:1
  for (const dark of [false, true]) {
    it(`Restspur des Umkreis-Reglers mindestens 3:1 gegen die Dialogfläche (${dark ? 'dunkel' : 'hell'})`, async () => {
      const before = setDarkTheme(dark);
      try {
        await setup();
        const track = getComputedStyle((fixture.nativeElement as HTMLElement).querySelector('.radius .mdc-slider__track--inactive')!);
        const [r, g, b, a] = parseColor(track.backgroundColor);
        const surface = resolveColor(dark ? 'var(--mat-sys-surface-container-high)' : 'var(--mat-sys-surface)');
        expect(contrast([r, g, b, a * Number(track.opacity)], surface)).toBeGreaterThanOrEqual(3);
      } finally { setDarkTheme(before); }
    });
  }

  it('macht aus einer Null-Teilnehmerzahl kein Filterkriterium', async () => {
    await setup();
    component.name = 'Zuhause';
    component.choose({ label: 'Wien', country: 'AT', postalCode: null, lat: 48.2, lon: 16.37 });
    component.minPlayers = 0;

    component.save();

    const req = expectSave();
    expect(req.request.body.minPlayers).toBeNull();
    req.flush(saved(req.request.body));
  });

  // ----- Ohne Lexikon-Treffer anlegbar, Suche mit Rueckmeldung (F6-007) --------

  it('nimmt den Browser-Standort samt nächstem Ort als Mittelpunkt', async () => {
    await setup();
    const geolocation = TestBed.inject(GeolocationService);
    spyOnProperty(geolocation, 'supported').and.returnValue(true);
    spyOn(geolocation, 'current').and.returnValue(of({ lat: 47.27, lon: 11.39, accuracyM: 30 }));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('my_location');

    component.useCurrentLocation();
    http.expectOne(r => r.url === '/api/tournament-directory/places/nearest')
      .flush({ label: '6020 Innsbruck (AT)', country: 'AT', postalCode: '6020', lat: 47.26, lon: 11.4 });

    expect(component.placeQuery).toBe('6020 Innsbruck (AT)');
    expect(component.locating()).toBeFalse();
    component.name = 'Zuhause';
    component.save();
    // Mittelpunkt sind die Koordinaten des GERAETS, der Ort ist nur die Beschriftung.
    const req = expectSave();
    expect(req.request.body).toEqual(jasmine.objectContaining({ name: 'Zuhause', lat: 47.27, lon: 11.39, placeQuery: '6020 Innsbruck (AT)' }));
    req.flush(saved(req.request.body));
  });

  it('legt das Profil auch ohne Ort im Lexikon an — mit den Koordinaten als Beschriftung', async () => {
    await setup();
    const geolocation = TestBed.inject(GeolocationService);
    spyOnProperty(geolocation, 'supported').and.returnValue(true);
    spyOn(geolocation, 'current').and.returnValue(of({ lat: 59.91, lon: 10.75, accuracyM: 30 }));

    component.useCurrentLocation();
    http.expectOne(r => r.url === '/api/tournament-directory/places/nearest')
      .flush(null, { status: 204, statusText: 'No Content' });

    expect(component.placeQuery).toBe('59.910, 10.750');
    component.name = 'Oslo';
    component.save();
    const req = expectSave();
    expect(req.request.body).toEqual(jasmine.objectContaining({ name: 'Oslo', lat: 59.91, lon: 10.75 }));
    req.flush(saved(req.request.body));
  });

  it('meldet eine abgelehnte Standortfreigabe', async () => {
    await setup();
    const geolocation = TestBed.inject(GeolocationService);
    spyOnProperty(geolocation, 'supported').and.returnValue(true);
    spyOn(geolocation, 'current').and.returnValue(throwError(() => 'denied'));

    component.useCurrentLocation();
    fixture.detectChanges();

    expect(component.locating()).toBeFalse();
    expect(component.locationError()).toBe('denied');
    expect(fixture.nativeElement.textContent).toContain('tournamentDirectory.place.error.denied');
    expect(component.lat).toBeNull();
  });

  it('sagt „kein Ort gefunden" und übersteht einen Fehler der Ortssuche', async () => {
    await setup();

    component.onPlaceInput('Kleinstdorf');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places').flush([]);
    fixture.detectChanges();
    expect(component.noMatch).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('tournamentDirectory.place.noMatch');

    component.onPlaceInput('Kleinstdorfx');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places')
      .flush('kaputt', { status: 500, statusText: 'Server Error' });
    expect(component.searchFailed).toBeTrue();
    expect(component.searching).toBeFalse();

    // Der Such-Strom lebt noch: die naechste Eingabe fragt wieder.
    component.onPlaceInput('Salzburg');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places')
      .flush([{ label: '5020 Salzburg (AT)', country: 'AT', postalCode: '5020', lat: 47.8, lon: 13.04 }]);
    expect(component.suggestions.length).toBe(1);
    expect(component.searchFailed).toBeFalse();
  });

  // ----- Speichern im Dialog: Fehler lassen die Eingaben stehen (F6-003) ----------

  function fillValid() {
    component.name = 'Zuhause';
    component.choose({ label: '6380 St. Johann (AT)', country: 'AT', postalCode: '6380', lat: 47.52, lon: 12.42 });
    component.radiusKm = 150;
    component.selectedSpeeds = ['Rapid'];
    component.weekendOnly = true;
  }

  /**
   * Zweites Profil, wieder „Zuhause" genannt: vorher schloss der Dialog VOR dem Speichern, das 409
   * kam als „konnte nicht gespeichert werden", und Ort, Umkreis und Bedenkzeiten waren weg.
   */
  it('bleibt bei „Name schon vergeben" (409) offen, behält die Eingaben und nennt den Grund', async () => {
    await setup();
    fillValid();

    component.save();
    expect(component.saving).toBeTrue();
    expectSave().flush({ message: 'A search profile with this name already exists.' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();

    expect(closed).toBeUndefined();
    expect(component.saving).toBeFalse();
    expect(component.error).toBe('tournamentDirectory.profile.errorNameTaken');
    expect(fixture.nativeElement.textContent).toContain('tournamentDirectory.profile.errorNameTaken');
    expect(component.lat).toBe(47.52);
    expect(component.radiusKm).toBe(150);
    expect(component.selectedSpeeds).toEqual(['Rapid']);
    expect(component.weekendOnly).toBeTrue();

    // Neuer Name, zweiter Versuch — aus demselben Dialog.
    component.name = 'Zweitwohnsitz';
    component.save();
    const req = expectSave();
    expect(req.request.body).toEqual(jasmine.objectContaining({ name: 'Zweitwohnsitz', lat: 47.52 }));
    req.flush(saved(req.request.body, 21));
    expect(closed).toEqual(jasmine.objectContaining({ id: 21, name: 'Zweitwohnsitz' }));
    expect(component.error).toBeNull();
  });

  it('nennt beim 21. Profil die Obergrenze des Servers', async () => {
    await setup();
    fillValid();

    component.save();
    expectSave().flush({ message: 'At most 20 search profiles per user.' }, { status: 400, statusText: 'Bad Request' });

    expect(closed).toBeUndefined();
    expect(component.error).toBe('tournamentDirectory.profile.errorLimit');
    expect(component.errorParams).toEqual({ max: 20 });
  });

  it('meldet einen sonstigen Fehler allgemein und bleibt offen', async () => {
    await setup();
    fillValid();

    component.save();
    expectSave().flush('kaputt', { status: 500, statusText: 'Server Error' });

    expect(closed).toBeUndefined();
    expect(component.error).toBe('tournamentDirectory.profile.saveError');
    expect(component.name).toBe('Zuhause');
  });

  it('schickt bei einem Doppeltipp auf „Speichern" nur eine Anfrage', async () => {
    await setup();
    fillValid();

    component.save();
    component.save();
    fixture.detectChanges();
    const button = Array.from(fixture.nativeElement.querySelectorAll('mat-dialog-actions button') as NodeListOf<HTMLButtonElement>)
      .find(b => b.textContent?.includes('common.save'))!;
    expect(button.disabled).toBeTrue();

    const req = expectSave();
    req.flush(saved(req.request.body));
    expect(closed).toEqual(jasmine.objectContaining({ id: 9 }));
  });

  // d8-t-dialog-titel-fett / d8-t-suchprofil-hinweis-abstand: Baukasten-Titel und -Knopfleiste; Hinweis mit Abstand zum nächsten Feld
  it('Titel als mat-dialog-title, Inhalt/Knöpfe aus dem Baukasten, Felder mit dynamischer Hinweiszeile und 16 px Abstand', async () => {
    await setup();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2[mat-dialog-title]')).not.toBeNull();
    expect(el.querySelector('.dialog-title, .dialog-actions')).toBeNull();
    expect(el.querySelector('mat-dialog-content.form')).not.toBeNull();
    expect(el.querySelector('mat-dialog-actions')).not.toBeNull();
    expect(el.querySelectorAll('.mat-mdc-form-field-subscript-dynamic-size').length)
      .toBe(el.querySelectorAll('mat-form-field').length);
    expect(getComputedStyle(el.querySelector('.form')!).rowGap).toBe('16px');
    expect(getComputedStyle(el).paddingTop).toBe('0px');
  });
});
