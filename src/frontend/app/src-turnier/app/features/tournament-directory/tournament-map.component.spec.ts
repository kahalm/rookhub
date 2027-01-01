import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '@rh/core/auth.service';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { coarseRuleFor } from '@rh/testing/coarse-pointer-rules';
import { setDarkTheme, textContrast } from '@rh/testing/contrast';
import { setEinkActive } from '@rh/core/eink';
import { expectEdgeInFront } from '@rh/testing/eink-dialog';
import { inFrame } from '@rh/testing/phone-frame';
import { MapView, TournamentMapComponent } from './tournament-map.component';
import { DirectoryEntry } from './tournament-directory.model';

function entry(id: string, lat: number | null, lon: number | null,
               geoSource: DirectoryEntry['geoSource'] = 'City'): DirectoryEntry {
  return {
    id, chessResultsId: id, name: `Turnier ${id}`, federation: 'AUT', state: null,
    startDate: '2026-10-10', endDate: '2026-10-12', location: 'Salzburg', timeControl: null,
    speed: 'Standard', organizer: null, director: null, chiefArbiter: null,
    rounds: null, playerCount: null, lat, lon, geoSource, geoPlaceName: null,
    distanceKm: null, cancelled: false, subscribed: false, groupSize: 1, groups: [], venues: [],
    kind: 'Individual', isLeague: false, ageGroups: [], gender: 'Open',
    ignored: false, roundDates: [], sources: [],
  };
}

describe('TournamentMapComponent', () => {
  /** Angemeldet? Gast-Tests setzen das vor dem Aufbau auf false (Turnierseite seit 0.643.0 ohne Konto offen). */
  let signedIn = true;
  beforeEach(() => { signedIn = true; });

  let fixture: ComponentFixture<TournamentMapComponent>;
  let component: TournamentMapComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TournamentMapComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        // Das Popup ist inzwischen die gemeinsame Kurzansicht; die spricht mit dem Server
        // (merken, ausblenden) und braucht deshalb einen HttpClient.
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
      ],
    }).compileComponents();
    // Das Popup zeigt angemeldet vier Aktionen; Gaeste haben kein „Ausblenden“ (seit 0.643.0, eigener Test der Kurzansicht).
    if (!Object.getOwnPropertyDescriptor(TestBed.inject(AuthService), 'isLoggedIn')) spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    fixture = TestBed.createComponent(TournamentMapComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => fixture.destroy());

  /**
   * Alle Mikrotasks abarbeiten. Der erste Bericht kommt einen Mikrotask nach dem Aufbau,
   * `viewChanged` noch einen dahinter (siehe `emitBounds`) — ein einzelnes `await` reichte nicht.
   */
  const settle = () => new Promise<void>(resolve => setTimeout(resolve));

  it('meldet den sichtbaren Ausschnitt im Serverformat', async () => {
    let bounds: string | null = null;
    component.boundsChanged.subscribe(b => (bounds = b));

    fixture.detectChanges();   // ngAfterViewInit legt die Karte an
    // Der erste Bericht kommt bewusst erst NACH dem laufenden Durchlauf (sonst NG0100 beim
    // Elternteil, der daraufhin sein Ladeflag setzt).
    await Promise.resolve();

    expect(bounds).not.toBeNull();
    expect(bounds!).toMatch(/^-?\d+\.\d+,-?\d+\.\d+,-?\d+\.\d+,-?\d+\.\d+$/);
  });

  // ----- Gemerkter Ausschnitt (F6-018) ----------------------------------------

  it('startet ohne gemerkten Ausschnitt bei Österreich, Zoom 6', () => {
    fixture.detectChanges();
    const map = (component as any).map;

    expect(map.getZoom()).toBe(6);
    expect(map.getCenter().lat).toBeCloseTo(47.7, 1);
    expect(map.getCenter().lng).toBeCloseTo(13.4, 1);
  });

  it('startet beim gemerkten Ausschnitt und meldet ihn zurück', async () => {
    let view: unknown = null;
    component.viewChanged.subscribe(v => (view = v));
    component.initialView = { lat: 48.5, lon: 11.5, zoom: 9, centre: null };

    fixture.detectChanges();
    await settle();
    const map = (component as any).map;

    expect(map.getZoom()).toBe(9);
    expect(map.getCenter().lat).toBeCloseTo(48.5, 3);
    expect(map.getCenter().lng).toBeCloseTo(11.5, 3);
    expect(view).toEqual(jasmine.objectContaining({ zoom: 9, centre: null }));
  });

  // Zoom 13 mit Absicht: das Einpassen auf 100 km liegt mehr als vier Stufen darunter, Leaflet
  // springt dann ohne Animation — bei hoechstens vier Stufen zoomte es animiert und erst im
  // naechsten Bild, und die Erwartung kaeme zu frueh.
  it('passt nicht neu ein, wenn der gemerkte Ausschnitt zu DEMSELBEN Umkreis gehört', async () => {
    component.centre = { lat: 47.8, lon: 13.04, radiusKm: 100 };
    component.initialView = { lat: 47.95, lon: 13.3, zoom: 13, centre: '47.8|13.04|100' };

    fixture.detectChanges();
    await Promise.resolve();
    const map = (component as any).map;

    expect(map.getZoom()).toBe(13);
    expect(map.getCenter().lat).toBeCloseTo(47.95, 3);
  });

  /**
   * Nachtrag F6-018: ein neuer Umkreis laeuft IN der Aenderungserkennung des Elternteils hierher
   * (ngOnChanges). Springt Leaflet dabei ohne Animation (mehr als vier Stufen), kommt moveend
   * sofort — meldete die Karte `viewChanged` dann synchron, aenderte der Elternteil das Feld, das
   * er an `initialView` bindet, nach der Pruefung: NG0100 im Dev-Build.
   */
  it('meldet den Ausschnitt nach einem neuen Umkreis erst nach dem laufenden Durchlauf', async () => {
    const views: MapView[] = [];
    component.viewChanged.subscribe(v => views.push(v));
    component.initialView = { lat: 47.95, lon: 13.3, zoom: 13, centre: null };
    fixture.detectChanges();
    await settle();
    const before = views.length;

    fixture.componentRef.setInput('centre', { lat: 47.8, lon: 13.04, radiusKm: 100 });
    fixture.detectChanges();
    expect(views.length).withContext('viewChanged mitten in der Aenderungserkennung').toBe(before);

    await settle();
    expect(views.length).toBeGreaterThan(before);
    const last = views[views.length - 1];
    expect(last.centre).toBe('47.8|13.04|100');
    expect(last.zoom).withContext('auf den Umkreis eingepasst').toBeLessThan(13);
  });

  it('passt auf einen ANDEREN Umkreis neu ein, statt den alten Ausschnitt zu zeigen', async () => {
    component.centre = { lat: 48.21, lon: 16.37, radiusKm: 100 };
    component.initialView = { lat: 47.95, lon: 13.3, zoom: 13, centre: '47.8|13.04|100' };

    fixture.detectChanges();
    await Promise.resolve();
    const map = (component as any).map;

    expect(map.getZoom()).toBeLessThan(13);
    expect(map.getCenter().lng).toBeCloseTo(16.37, 0);
  });

  it('überspringt Einträge ohne Koordinaten, statt an ihnen zu scheitern', () => {
    component.entries = [entry('1', 47.8, 13.04), entry('2', null, null)];

    expect(() => fixture.detectChanges()).not.toThrow();
  });

  it('zeichnet den Umkreis, wenn ein Mittelpunkt gesetzt ist', () => {
    component.centre = { lat: 47.8, lon: 13.04, radiusKm: 50 };

    expect(() => fixture.detectChanges()).not.toThrow();
  });

  it('zeigt beim Start den GANZEN Umkreis, nicht einen Ausschnitt davon', async () => {
    // Passt Leaflet auf eine Flaeche der Groesse 0 ein, rechnet es die groesstmoegliche
    // Vergroesserung aus — man landet tief in einer Strasse statt beim ganzen Umkreis.
    const lat = 47.8, lon = 13.04, radiusKm = 100;
    let bounds: string | null = null;
    component.boundsChanged.subscribe(b => (bounds = b));
    component.centre = { lat, lon, radiusKm };

    fixture.detectChanges();
    await Promise.resolve();

    const [minLat, minLon, maxLat, maxLon] = bounds!.split(',').map(Number);
    const dLat = radiusKm / 111.32;
    const dLon = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
    expect(minLat).withContext('Suedrand des Kreises abgeschnitten').toBeLessThanOrEqual(lat - dLat);
    expect(maxLat).withContext('Nordrand des Kreises abgeschnitten').toBeGreaterThanOrEqual(lat + dLat);
    expect(minLon).withContext('Westrand des Kreises abgeschnitten').toBeLessThanOrEqual(lon - dLon);
    expect(maxLon).withContext('Ostrand des Kreises abgeschnitten').toBeGreaterThanOrEqual(lon + dLon);
  });

  it('holt die Kacheln von der eigenen Herkunft, nicht direkt von OpenStreetMap', () => {
    // Direkt zu laden setzt voraus, dass jeder Betrachter selbst ins offene Netz kommt.
    fixture.detectChanges();
    const src = fixture.nativeElement.querySelector('img.leaflet-tile')?.getAttribute('src') ?? '';
    expect(src.startsWith('/tiles/')).toBeTrue();
  });

  // ----- Klick auf einen Punkt: erst das Popup, dann die Detailseite -----------------

  /**
   * Klickt den Punkt in der MITTE der Karte an und gibt den Popup-Inhalt zurück.
   *
   * Die Punkte liegen auf einer Leinwand (`preferCanvas`), es gibt sie also NICHT als eigene
   * DOM-Knoten — der Klick muss an die richtige Pixelstelle. Deshalb setzen die Tests den
   * Mittelpunkt auf dieselben Koordinaten wie das Turnier: dann liegt der Punkt genau mittig.
   * `above` klickt so viele Pixel darueber, also in den Kopf des Pins.
   */
  function clickCentre(above = 0): void {
    const host: HTMLElement = fixture.nativeElement;
    const canvas = host.querySelector<HTMLCanvasElement>('canvas.leaflet-zoom-animated');
    expect(canvas).withContext('keine Zeichenfläche für die Punkte').not.toBeNull();

    const box = canvas!.getBoundingClientRect();
    const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 - above, bubbles: true };
    // Leaflet erkennt einen Klick erst nach mousedown/mouseup auf derselben Stelle.
    canvas!.dispatchEvent(new MouseEvent('mousedown', at));
    canvas!.dispatchEvent(new MouseEvent('mouseup', at));
    canvas!.dispatchEvent(new MouseEvent('click', at));
  }

  /** Die Kurzansicht im geöffneten Popup (ein Punkt, der für genau EIN Turnier steht). */
  function openPopupAtCentre(): HTMLElement {
    clickCentre();
    const host: HTMLElement = fixture.nativeElement;
    const popup = host.querySelector<HTMLElement>('.leaflet-popup-content .tc');
    expect(popup).withContext('kein Popup geöffnet').not.toBeNull();
    return popup!;
  }

  /** Der Popup-Inhalt eines GEBÜNDELTEN Punktes — die Liste bzw. die Ansicht darunter. */
  function openGroupAtCentre(): HTMLElement {
    clickCentre();
    const host: HTMLElement = fixture.nativeElement;
    const popup = host.querySelector<HTMLElement>('.leaflet-popup-content .tm-group');
    expect(popup).withContext('kein Popup geöffnet').not.toBeNull();
    return popup!;
  }

  /** Turnier und Kartenmittelpunkt auf dieselbe Stelle legen — der Punkt sitzt dann mittig. */
  function centredOn(...es: DirectoryEntry[]): void {
    component.entries = es;
    component.centre = { lat: es[0].lat!, lon: es[0].lon!, radiusKm: 5 };
    fixture.detectChanges();
  }

  it('öffnet beim Klick auf einen Punkt ein Popup, statt die Karte zu verlassen', () => {
    // Wer auf der Karte sucht, vergleicht — ein Klick, der wegnavigiert, reißt den Faden ab.
    let selected: DirectoryEntry | null = null;
    component.entrySelected.subscribe(e => (selected = e));
    centredOn(entry('1', 47.8, 13.04));

    const popup = openPopupAtCentre();

    expect(popup.querySelector('.tc-name')?.textContent?.trim()).toBe('Turnier 1');
    expect(selected).withContext('darf beim bloßen Anklicken NICHT weiterführen').toBeNull();
  });

  it('führt erst der Klick auf den Titel im Popup zur Detailseite', () => {
    let selected: DirectoryEntry | null = null;
    component.entrySelected.subscribe(e => (selected = e));
    centredOn(entry('1', 47.8, 13.04));

    openPopupAtCentre().querySelector<HTMLButtonElement>('.tc-name')!.click();

    expect(selected).not.toBeNull();
    expect(selected!.id).toBe('1');
  });

  it('zeigt Termin, Ort und die Kurzangaben im Popup', () => {
    const e = entry('1', 47.8, 13.04);
    e.playerCount = 42;
    e.cancelled = true;
    centredOn(e);

    const popup = openPopupAtCentre();
    // Der Text enthaelt die Symbolnamen des mat-icon davor — geprueft wird deshalb auf
    // Enthaltensein, nicht auf Gleichheit.
    const lines = [...popup.querySelectorAll('.tc-line')].map(n => n.textContent ?? '');
    expect(lines.length).toBe(2);
    // Sprachgerecht, nicht ISO (Codereview F6-010); ohne gewaehlte Sprache englisch.
    expect(lines[0].replace(/\s/g, ' ')).toContain('Oct 10 – 12, 2026');
    expect(lines[1]).toContain('Salzburg');
    expect(popup.querySelectorAll('.badge').length).toBeGreaterThanOrEqual(3);
    expect(popup.querySelector('.badge.warn')).withContext('abgesagt fehlt').not.toBeNull();

    // Und die vier Aktionen, die die Kurzansicht ueberall gleich anbietet.
    expect(popup.querySelectorAll('.tc-actions button').length).toBe(4);
  });

  // ----- Handy: Popup-Breite und Trefferflaeche --------------------------------------

  /** Karte so breit wie ein kleines Handy bzw. ein Desktop. Der Host ist ein Inline-Element. */
  function mapWidth(px: number): void {
    const host: HTMLElement = fixture.nativeElement;
    host.style.display = 'block';
    host.style.width = `${px}px`;
  }

  it('macht das Popup auf einer schmalen Karte schmaler als die Karte', () => {
    // Auf 360 px war es 3 px breiter als die Karte: rechter Rand und ein Drittel des
    // Schliessen-X abgeschnitten.
    mapWidth(344);
    centredOn(entry('1', 47.8, 13.04));

    const [popup] = popupOptions(component);
    expect(popup.maxWidth!).toBeLessThanOrEqual(344 - 60);
    expect(popup.minWidth!).toBeLessThanOrEqual(popup.maxWidth!);
  });

  it('lässt die Popup-Breite am Desktop unverändert', () => {
    mapWidth(800);
    centredOn(entry('1', 47.8, 13.04));

    const [popup] = popupOptions(component);
    expect(popup.minWidth).toBe(220);
    expect(popup.maxWidth).toBe(300);
  });

  /**
   * Auf Touch-Geraeten bekommt der Canvas-Renderer 8 px Klick-Toleranz: ein einzelner Pin ist
   * ~16 px breit und mit dem Finger kaum zu treffen. Mit der Maus nicht — die ist praezise, und
   * der Hover-Hinweis soll nicht neben dem Pin aufgehen.
   */
  it('gibt dem Renderer auf Touch-Geräten 8 px Klick-Toleranz', () => {
    fakePointer(true);
    fixture.detectChanges();

    expect(rendererTolerance(component)).toBe(8);
  });

  it('lässt die Klick-Toleranz mit der Maus bei 0', () => {
    fakePointer(false);
    fixture.detectChanges();

    expect(rendererTolerance(component)).toBe(0);
  });

  /** Taeuscht das Zeigegeraet vor; alle anderen Medienabfragen laufen weiter ans Original. */
  function fakePointer(coarse: boolean): void {
    const original = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake((query: string) =>
      query === '(pointer: coarse)' ? ({ matches: coarse } as MediaQueryList) : original(query));
  }

  /**
   * Die Karte nimmt bis zu 70 % der Bildschirmhoehe ein. Mit Leaflets Vorgaben zoomte das Mausrad
   * sie beim Hinunterscrollen, und am Handy verschob jeder Wisch auf ihr die Karte statt der
   * Seite (touch-action: none) — „Dein Turnier fehlt?" darunter erreichte man kaum.
   */
  it('zoomt mit dem Mausrad erst nach einem Klick in die Karte und nur, solange der Zeiger darauf bleibt', () => {
    fakePointer(false);
    fixture.detectChanges();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map = (component as any).map;
    const host = component.mapEl.nativeElement;

    expect(map.scrollWheelZoom.enabled()).withContext('Rad zoomt schon beim Drueberscrollen').toBeFalse();

    host.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(map.scrollWheelZoom.enabled()).withContext('nach dem Klick').toBeTrue();

    host.dispatchEvent(new MouseEvent('mouseleave'));
    expect(map.scrollWheelZoom.enabled()).withContext('nach dem Verlassen').toBeFalse();
  });

  it('erklärt beim Mausrad über der noch nicht angeklickten Karte, wie man zoomt', () => {
    fakePointer(false);
    fixture.detectChanges();
    const host = component.mapEl.nativeElement;

    host.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
    fixture.detectChanges();

    expect(component.gestureHint()).toBe('wheel');
    expect((fixture.nativeElement as HTMLElement).querySelector('.gesture-hint')).not.toBeNull();
  });

  it('lässt am Handy einen Finger die Seite scrollen, statt die Karte zu verschieben', () => {
    fakePointer(true);
    fixture.detectChanges();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map = (component as any).map;
    const host = component.mapEl.nativeElement;

    expect(map.dragging.enabled()).withContext('ein Finger verschiebt die Karte').toBeFalse();
    // Leaflets Stylesheet: nur mit Ziehen UND Kneifen steht touch-action auf none.
    expect(getComputedStyle(host).touchAction).not.toBe('none');

    host.dispatchEvent(new TouchEvent('touchmove', {
      bubbles: true,
      touches: [new Touch({ identifier: 1, target: host, clientX: 10, clientY: 10 })],
    }));
    fixture.detectChanges();
    expect(component.gestureHint()).toBe('touch');
  });

  /**
   * Gemessen am Handy (390x844): 591 px Karte, 70 % des Bildschirms. Ein Viewport von 390 px
   * laesst sich in Karma nicht herstellen — geprueft wird deshalb die Regel selbst, die der
   * Browser auf schmalen Bildschirmen anwendet.
   */
  it('begrenzt die Karte auf schmalen Bildschirmen auf gut die halbe Bildschirmhöhe', () => {
    fixture.detectChanges();

    const caps: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSMediaRule) || !rule.media.mediaText.includes('max-width: 768px')) continue;
        for (const inner of Array.from(rule.cssRules)) {
          if (inner instanceof CSSStyleRule && inner.selectorText.startsWith('.map-host')) {
            caps.push(inner.style.maxHeight);
          }
        }
      }
    }
    expect(caps).withContext('keine Hoehengrenze fuer schmale Bildschirme').toContain('55svh');
  });

  it('lässt die Karte mit der Maus weiterhin ziehen', () => {
    fakePointer(false);
    fixture.detectChanges();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((component as any).map.dragging.enabled()).toBeTrue();
  });

  it('zoomt auf Wunsch eine Stufe weiter heraus als der eingepasste Ausschnitt', async () => {
    // Auf der Detailseite sitzt der eingepasste Ausschnitt so knapp um den Ort, dass die
    // Umgebung fehlt, an der man ihn erkennt.
    const centre = { lat: 47.8, lon: 13.04, radiusKm: 6 };

    let eng: string | null = null;
    component.boundsChanged.subscribe(b => (eng = b));
    component.centre = centre;
    fixture.detectChanges();
    await Promise.resolve();
    const engSpan = Number(eng!.split(',')[2]) - Number(eng!.split(',')[0]);

    fixture.destroy();
    // Das Popup zeigt angemeldet vier Aktionen; Gaeste haben kein „Ausblenden“ (seit 0.643.0, eigener Test der Kurzansicht).
    if (!Object.getOwnPropertyDescriptor(TestBed.inject(AuthService), 'isLoggedIn')) spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    fixture = TestBed.createComponent(TournamentMapComponent);
    component = fixture.componentInstance;
    let weit: string | null = null;
    component.boundsChanged.subscribe(b => (weit = b));
    component.centre = centre;
    component.zoomOutSteps = 1;
    fixture.detectChanges();
    await Promise.resolve();
    const weitSpan = Number(weit!.split(',')[2]) - Number(weit!.split(',')[0]);

    // Eine Zoomstufe = doppelter Ausschnitt.
    expect(weitSpan / engSpan).toBeCloseTo(2, 1);
  });

  it('zeichnet je Spielort einen Punkt, nicht nur den Hauptort', () => {
    // Bei Ligen nennt chess-results mehrere („Mayrhofen, St.Veit"). Mit nur dem Hauptort
    // verschwände ein Turnier die Hälfte seiner Orte.
    const liga = entry('1', 47.17, 11.87);
    liga.venues = [
      { name: 'Mayrhofen', lat: 47.17, lon: 11.87, geoSource: 'City' },
      { name: 'St. Veit an der Glan', lat: 46.77, lon: 14.36, geoSource: 'PostalCode' },
    ];
    component.entries = [liga];
    // Weit genug herausgezoomt, dass beide Orte im Bild sind.
    component.centre = { lat: 47.0, lon: 13.1, radiusKm: 200 };

    fixture.detectChanges();

    // Die Punkte liegen auf der Leinwand — gezählt wird über die Leaflet-Ebene.
    const layers = (component as unknown as { markerLayer: { getLayers(): unknown[] } }).markerLayer;
    expect(layers.getLayers().length).toBe(2);
  });

  it('zeichnet ohne Spielort-Liste weiterhin den einen Ort des Eintrags', () => {
    component.entries = [entry('1', 47.8, 13.04)];
    fixture.detectChanges();

    const layers = (component as unknown as { markerLayer: { getLayers(): unknown[] } }).markerLayer;
    expect(layers.getLayers().length).toBe(1);
  });

  // ----- Mehrere Turniere auf DERSELBEN Koordinate ----------------------------------
  //
  // Gemeldet an zwei Tiroler Ligen, deren Ortstext nur „Tirol" lautet: beide sitzen auf der
  // Landesmitte, und der zweite Pin lag exakt unter dem ersten — unerreichbar, ohne dass etwas
  // darauf hindeutete.

  it('fasst Punkte auf derselben Koordinate zu EINEM Pin mit Anzahl zusammen', () => {
    component.entries = [entry('1', 47.2178, 11.6411, 'Region'),
                         entry('2', 47.2178, 11.6411, 'Region'),
                         entry('3', 47.2178, 11.6411, 'Region')];
    fixture.detectChanges();

    const pins = markerOptions(component);
    expect(pins.length).withContext('drei Pins übereinander statt einem').toBe(1);
    expect(pins[0].count).toBe(3);
  });

  it('lässt Turniere auf verschiedenen Koordinaten einzeln', () => {
    component.entries = [entry('1', 47.8, 13.04), entry('2', 47.9, 13.1)];
    fixture.detectChanges();

    const pins = markerOptions(component);
    expect(pins.length).toBe(2);
    // Ohne Bündelung trägt der Pin keine Zahl — „1" auf jedem Punkt wäre nur Rauschen.
    expect(pins.every(p => p.count === 1)).toBeTrue();
  });

  it('nennt im Popup JEDES Turnier des Punktes, nicht nur das oberste', () => {
    centredOn(entry('1', 47.2178, 11.6411, 'Region'),
              entry('2', 47.2178, 11.6411, 'Region'));

    const rows = [...openGroupAtCentre().querySelectorAll('.tm-group-name')]
      .map(n => n.textContent?.trim());

    expect(rows).toEqual(['Turnier 1', 'Turnier 2']);
  });

  it('hält die Liste im dunklen Design lesbar: Popup in Dialogfarbe, Name und Datum ≥ 4,5:1 (d14)', () => {
    const before = setDarkTheme(true);
    try {
      centredOn(entry('1', 47.2178, 11.6411, 'Region'),
                entry('2', 47.2178, 11.6411, 'Region'));
      const row = openGroupAtCentre().querySelector<HTMLElement>('.tm-group-row')!;
      expect(textContrast(row.querySelector<HTMLElement>('.tm-group-name')!)).toBeGreaterThanOrEqual(4.5);
      expect(textContrast(row.querySelector<HTMLElement>('.tm-group-when')!)).toBeGreaterThanOrEqual(4.5);
    } finally {
      setDarkTheme(before);
    }
  });

  // d14-t-karte-legende-ueber-popup: der Kasten liegt über Leaflets Karten-Ebene, am Handy also über dem Popup
  it('offenes Popup: „Einfärben nach“ tritt zurück und kommt danach wieder; mit E-Ink (unter der Karte) bleibt es', () => {
    centredOn(entry('1', 47.2178, 11.6411, 'Region'), entry('2', 47.2178, 11.6411, 'Region'));
    const chrome = () => { fixture.detectChanges(); return getComputedStyle(fixture.nativeElement.querySelector('.map-chrome')).visibility; };
    const open = (): boolean => { fixture.detectChanges(); return fixture.nativeElement.querySelector('.map-wrap').classList.contains('popup-open'); };
    expect(chrome()).toBe('visible');
    expect(open()).toBeFalse();
    openGroupAtCentre();
    expect(chrome()).toBe('hidden');
    expect(open()).withContext('am Handy weichen damit auch die Zoomknöpfe (d16)').toBeTrue();
    fixture.nativeElement.querySelector('.map-wrap').classList.add('eink');
    expect(chrome()).toBe('visible');
    fixture.nativeElement.querySelector('.map-wrap').classList.remove('eink');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (component as any).map.closePopup();
    expect(chrome()).toBe('visible');
    expect(open()).toBeFalse();
  });

  // d16-t-karten-zoomknoepfe-ueber-popup
  it('am Handy (390 px) verschwinden die Zoomknöpfe, solange ein Popup offen ist', async () => {
    const frame = window.frameElement as HTMLElement | null;
    if (!frame) pending('Karma läuft nicht im iframe');
    centredOn(entry('1', 47.8, 13.04));
    const zoom = () => { fixture.detectChanges(); return getComputedStyle(fixture.nativeElement.querySelector('.leaflet-control-zoom')).visibility; };
    openPopupAtCentre();
    expect(zoom()).withContext('breites Fenster').toBe('visible');
    const prev = frame!.style.width;
    try {
      frame!.style.width = '390px';
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      expect(zoom()).toBe('hidden');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (component as any).map.closePopup();
      expect(zoom()).toBe('visible');
    } finally { frame!.style.width = prev; }
  });

  // d16-t-karten-popup-spitze-neben-pin: ab zwei Stellen (Kopfradius 13) nahm Leaflet den Klickpunkt statt des Ortes
  it('Popup sitzt am Ort der Marke, auch beim Klick in den Kopf eines großen Bündels', () => {
    centredOn(...Array.from({ length: 15 }, (_, i) => entry(String(i + 1), 47.2178, 11.6411, 'Region')));
    clickCentre(18);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const at = (component as any).popupContent.openPopup?.getLatLng();
    expect(at).withContext('kein Popup geöffnet').toBeTruthy();
    expect(at.lat).toBeCloseTo(47.2178, 6);
    expect(at.lng).toBeCloseTo(11.6411, 6);
  });

  // d16-t-karten-popup-fremde-schrift
  it('Popup in der Schrift der Seite, nicht in Leaflets Helvetica', () => {
    fixture.nativeElement.style.fontFamily = 'Roboto, sans-serif';
    centredOn(entry('1', 47.8, 13.04));
    const content = openPopupAtCentre().closest('.leaflet-popup-content')!;
    expect(getComputedStyle(content).fontFamily).toBe(getComputedStyle(fixture.nativeElement).fontFamily);
  });

  // d16-t-karten-bedienelemente-tippziele
  it('Finger: Schließkreuz, Zoomknöpfe und „Zurück“ 44 px; der Popup-Inhalt liegt nicht unter dem Kreuz', () => {
    fakePointer(true);
    mapWidth(344);
    centredOn(entry('1', 47.8, 13.04));
    for (const sel of ['.leaflet-popup-close-button', '.leaflet-bar a']) {
      const rule = coarseRuleFor(sel);
      expect([rule?.style.width, rule?.style.height]).withContext(sel).toEqual(['44px', '44px']);
    }
    expect(coarseRuleFor('.tm-group-back')?.style.minHeight).toBe('44px');
    expect(coarseRuleFor('.leaflet-popup-content')?.style.marginRight).toBe('44px');
    // linker Rand 20 + Inhalt + rechter Rand 44 passt samt autoPan-Abstand in die Karte
    expect(20 + popupOptions(component)[0].maxWidth! + 44).toBeLessThanOrEqual(344 - 10);
  });

  it('lange Liste im Popup: Weiterscroll-Schatten am unteren Rand (d14)', () => {
    centredOn(...Array.from({ length: 30 }, (_, i) => entry(String(i + 1), 47.2178, 11.6411, 'Region')));
    const style = getComputedStyle(openGroupAtCentre().querySelector('.tm-group-list')!);
    expect(style.backgroundImage).toContain('radial-gradient');
    expect(style.backgroundAttachment).toBe('local, scroll');
  });

  it('E-Ink: harte Kante deckend vor der angeschnittenen Zeile, am Listenende verdeckt (d16)', () => {
    centredOn(...Array.from({ length: 30 }, (_, i) => entry(String(i + 1), 47.2178, 11.6411, 'Region')));
    const list = openGroupAtCentre().querySelector<HTMLElement>('.tm-group-list')!;
    const first = () => list.querySelector('.tm-group-row')!.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const before = [first(), list.offsetHeight];
    setEinkActive(true);
    try {
      expect([first(), list.offsetHeight]).toEqual(before);
      inFrame(fixture.nativeElement, 480, root => {
        const box = root.querySelector<HTMLElement>('.tm-group-list')!;
        root.replaceChildren(root.querySelector('.leaflet-popup-content-wrapper')!);   // ohne Kartenausschnitt, der es abschneidet
        root.style.cssText = 'display: block; width: 300px';
        expect(box.ownerDocument.defaultView!.getComputedStyle(box, '::before').backgroundColor).toBe('rgb(255, 255, 255)');
        expectEdgeInFront(box);
      }, 640);
    } finally { setEinkActive(false); }
  });

  it('d16-t-eink2-karten-popup-rahmen / -schatten: weiß, 2 px schwarz als Innenschatten, gleich hoch; die Spitze schließt an', () => {
    centredOn(entry('1', 47.2178, 11.6411));
    const wrap = openPopupAtCentre().closest<HTMLElement>('.leaflet-popup-content-wrapper')!;
    const tip = fixture.nativeElement.querySelector('.leaflet-popup-tip') as HTMLElement;
    const height = wrap.offsetHeight;
    expect(getComputedStyle(wrap).boxShadow).toContain('14px');
    setEinkActive(true);
    try {
      for (const e of [wrap, tip]) {
        expect(getComputedStyle(e).backgroundColor).withContext(e.className).toBe('rgb(255, 255, 255)');
        expect(getComputedStyle(e).boxShadow).withContext(e.className).toBe('rgb(0, 0, 0) 0px 0px 0px 2px inset');
      }
      expect(wrap.offsetHeight).toBe(height);
      // Ansatz der Spitze liegt auf der unteren Linie: ihre weiße Fläche überdeckt die 2 px dort.
      expect(wrap.getBoundingClientRect().bottom - tip.parentElement!.getBoundingClientRect().top).toBeCloseTo(2, 1);
    } finally { setEinkActive(false); }
  });

  it('d16-t-eink2-karte-zoomknoepfe-rahmen: Zoomknöpfe und Trennlinie 2 px schwarz, an der Zoomgrenze gestrichelt', () => {
    centredOn(entry('1', 47.8, 13.04));
    const bar = fixture.nativeElement.querySelector('.leaflet-bar') as HTMLElement;
    const [plus, minus] = Array.from(bar.querySelectorAll('a'));
    expect(getComputedStyle(plus).borderBottomWidth).toBe('1px');
    setEinkActive(true);
    try {
      const b = getComputedStyle(bar), p = getComputedStyle(plus);
      expect([b.borderTopWidth, b.borderTopStyle, b.borderTopColor, b.boxShadow]).toEqual(['2px', 'solid', 'rgb(0, 0, 0)', 'none']);
      expect([p.borderBottomWidth, p.borderBottomColor]).toEqual(['2px', 'rgb(0, 0, 0)']);
      minus.classList.add('leaflet-disabled');
      const m = getComputedStyle(minus);
      expect([m.color, m.backgroundColor, m.outlineStyle, m.outlineWidth]).toEqual(['rgb(51, 51, 51)', 'rgb(255, 255, 255)', 'dashed', '2px']);
      expect(p.outlineStyle).toBe('none');
    } finally { setEinkActive(false); }
  });

  it('d16-t-eink2-karten-popup-rahmen: Kurzhinweis am Pin mit 2-px-Rahmen statt Schatten', () => {
    centredOn(entry('1', 47.8, 13.04));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (component as any).markerLayer.getLayers()[0].openTooltip();
    const tip = fixture.nativeElement.querySelector('.leaflet-tooltip') as HTMLElement;
    setEinkActive(true);
    try {
      const cs = getComputedStyle(tip);
      expect([cs.borderTopWidth, cs.borderTopColor, cs.boxShadow]).toEqual(['2px', 'rgb(0, 0, 0)', 'none']);
      expect(getComputedStyle(tip, '::before').borderTopColor).toBe('rgb(0, 0, 0)');
    } finally { setEinkActive(false); }
  });

  // d15-t-karten-popup-hoeher-als-karte: auf der 269 px hohen Karte (Boox 200 %) ragte das Popup oben und unten hinaus
  it('Popup eines Bündels bleibt niedriger als eine niedrige Karte', () => {
    component.height = '269px';
    centredOn(...Array.from({ length: 15 }, (_, i) => entry(String(i + 1), 47.2178, 11.6411, 'Region')));
    const popup = openGroupAtCentre();
    expect(popup.closest<HTMLElement>('.leaflet-popup-content-wrapper')!.offsetHeight).toBeLessThan(269);
    expect(popup.querySelector<HTMLElement>('.tm-group-list')!.clientHeight).toBeGreaterThan(60);
  });

  it('führt von der Liste in die Kurzansicht und wieder zurück', () => {
    centredOn(entry('1', 47.2178, 11.6411, 'Region'),
              entry('2', 47.2178, 11.6411, 'Region'));
    const popup = openGroupAtCentre();
    // Der Knoten allein genügt nicht: das geschlossene Popup steht während des Ausblendens noch im Dokument (d14).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const open = (): boolean => !!(component as any).popupContent.openPopup;

    popup.querySelectorAll<HTMLButtonElement>('.tm-group-row')[1].click();

    expect(popup.querySelector('.tc-name')?.textContent?.trim()).toBe('Turnier 2');
    expect(open()).withContext('Popup nach dem Tippen auf die Zeile geschlossen').toBeTrue();

    popup.querySelector<HTMLButtonElement>('.tm-group-back')!.click();
    expect(open()).withContext('Popup nach „Zurück“ geschlossen').toBeTrue();

    expect(popup.querySelectorAll('.tm-group-row').length).toBe(2);
    expect(popup.querySelector('.tc')).withContext('Kurzansicht nicht abgeräumt').toBeNull();
  });

  it('nennt im Hover-Hinweis Name, Termin und Ort — maskiert, weil der Text von außen kommt', () => {
    component.entries = [{ ...entry('1', 47.8, 13.04), name: 'Open <b>&</b> "A"' }];
    fixture.detectChanges();

    const [html] = tooltipHtml(component);
    expect(html.replace(/\s/g, ' ')).toBe(
      '<strong>Open &lt;b&gt;&amp;&lt;/b&gt; &quot;A&quot;</strong><br>Oct 10 – 12, 2026<br>Salzburg');
  });

  it('nennt im Hover-Hinweis eines Bündels die Anzahl statt eines der Turniere', () => {
    component.entries = [entry('1', 47.2178, 11.6411), entry('2', 47.2178, 11.6411)];
    fixture.detectChanges();

    expect(tooltipHtml(component)).toEqual(['<strong>tournamentDirectory.map.samePoint</strong><br>Salzburg']);
  });

  it('nennt über der Liste eines Bündels Kopf, Ort und — bei Regionsmitten — den Grund', () => {
    centredOn(entry('1', 47.2178, 11.6411, 'Region'),
              entry('2', 47.2178, 11.6411, 'Region'));
    const popup = openGroupAtCentre();

    expect(popup.querySelector('.tm-group-head')?.textContent).toBe('tournamentDirectory.map.samePoint');
    expect(popup.querySelector('.tm-group-place')?.textContent).toBe('Salzburg');
    expect(popup.querySelector('.tm-group-vague')?.textContent).toBe('tournamentDirectory.map.samePointVague');
    expect([...popup.querySelectorAll('.tm-group-when')].map(n => n.textContent?.replace(/\s/g, ' ')))
      .toEqual(['Oct 10 – 12, 2026', 'Oct 10 – 12, 2026']);
  });

  it('lässt den Grund weg, wenn ein Spielort des Bündels genau verortet ist', () => {
    centredOn(entry('1', 47.2178, 11.6411, 'Region'),
              { ...entry('2', 47.2178, 11.6411, 'City'), subscribed: true });
    const popup = openGroupAtCentre();

    expect(popup.querySelector('.tm-group-vague')).toBeNull();
    const rows = [...popup.querySelectorAll('.tm-group-row')];
    expect(rows.map(r => r.classList.contains('is-marked'))).toEqual([false, true]);
  });

  it('hebt den gebündelten Punkt hervor, sobald EINES seiner Turniere gemerkt ist', () => {
    const a = entry('1', 47.2178, 11.6411, 'Region');
    const b = entry('2', 47.2178, 11.6411, 'Region');
    component.entries = [a, b];
    fixture.detectChanges();
    const vorher = markerStyles(component)[0].color;

    component.applySubscribed(b, true);

    // Ein gemerktes Turnier unter fünf anderen ginge sonst unter — der Punkt gehört ihnen allen.
    expect(markerStyles(component)[0].color).not.toBe(vorher);
  });

  // ----- Einfärben nach einem Merkmal --------------------------------------------------

  it('färbt die Punkte nach dem gewählten Merkmal, nicht nach „gemerkt"', () => {
    // „Wo ist ein Schnellschachturnier" soll ohne einen einzigen Klick zu beantworten sein.
    component.entries = [entry('1', 47.8, 13.04), { ...entry('2', 47.9, 13.1), speed: 'Rapid' }];
    fixture.detectChanges();

    const [standard, rapid] = markerStyles(component);
    expect(standard.fillColor).not.toBe(rapid.fillColor);
  });

  // P15/4e: der gemerkte Zustand (Einfärben nach Geschlechtsklasse) kommt vor dem ersten Zeichnen.
  // Die Pins waren richtig gefärbt, die Auswahl zeigte aber „Bedenkzeit".
  it('zeigt ein gemerktes Merkmal schon beim Aufbau in der Auswahl', () => {
    component.colourBy = 'gender';
    component.entries = [entry('1', 47.8, 13.04)];
    fixture.detectChanges();

    const select: HTMLSelectElement = fixture.nativeElement.querySelector('.colour-by select');
    expect(select.value).toBe('gender');
  });

  it('schaltet auf ein anderes Merkmal um und meldet die Wahl nach draußen', () => {
    const gewaehlt: string[] = [];
    component.colourByChange.subscribe(c => gewaehlt.push(c));
    component.entries = [entry('1', 47.8, 13.04), { ...entry('2', 47.9, 13.1), kind: 'Team' }];
    fixture.detectChanges();
    const vorher = markerStyles(component).map(s => s.fillColor);

    const select: HTMLSelectElement =
      fixture.nativeElement.querySelector('.colour-by select');
    select.value = 'kind';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(gewaehlt).toEqual(['kind']);
    // Nach Turnierart unterscheiden sich die beiden, nach Bedenkzeit taten sie es nicht.
    expect(vorher[0]).toBe(vorher[1]);
    const nachher = markerStyles(component).map(s => s.fillColor);
    expect(nachher[0]).not.toBe(nachher[1]);
  });

  it('behauptet auf einem gemischten Bündel keine Klasse', () => {
    component.entries = [{ ...entry('1', 47.2178, 11.6411), speed: 'Rapid' },
                         { ...entry('2', 47.2178, 11.6411), speed: 'Blitz' }];
    fixture.detectChanges();

    expect(markerStyles(component)[0].fillColor).toBe('#79808a');
    // Und die Legende erklärt die graue Marke, sobald es eine gibt.
    fixture.nativeElement.querySelector('.legend-toggle').click();
    fixture.detectChanges();
    const legende: string = fixture.nativeElement.querySelector('.legend').textContent;
    expect(legende).toContain('tournamentDirectory.map.legend.mixed');
  });

  it('zeigt „gemerkt" als Ring, damit die Füllung die Klasse behalten kann', () => {
    const gemerkt = { ...entry('1', 47.8, 13.0), subscribed: true };
    const offen = entry('2', 47.9, 13.1);
    component.entries = [offen, gemerkt];
    fixture.detectChanges();

    const stile = markerStyles(component);
    const g = stile.find(s => s.weight === 4);
    expect(g).withContext('gemerkt ohne dicken Ring').toBeDefined();
    // Dieselbe Bedenkzeit, also dieselbe Füllung — unterschieden wird über den Rand.
    expect(stile[0].fillColor).toBe(stile[1].fillColor);
    expect(g!.color).not.toBe(stile.find(s => s.weight === 2)!.color);
  });

  it('listet in der Legende die Klassen des gewählten Merkmals', () => {
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.legend-toggle').click();
    fixture.detectChanges();
    const zeilen = [...fixture.nativeElement.querySelectorAll('.legend li')]
      .map((n: Element) => n.textContent?.trim());

    expect(zeilen[0]).toContain('tournamentDirectory.speed.Standard');
    // „gemerkt" und „nur ungefähr" liegen ÜBER dem Merkmal und stehen deshalb immer dabei.
    expect(zeilen.at(-2)).toContain('tournamentDirectory.map.legend.bookmarked');
    expect(zeilen.at(-1)).toContain('tournamentDirectory.map.legend.approximate');
  });

  it('hält die Legende zugeklappt, bis jemand sie aufschlägt', () => {
    // Sie erklärt eine Bildsprache, die man EINMAL nachliest — dauerhaft aufgeklappt verdeckt sie
    // auf einem Handy ein Viertel der Karte, also genau das, wofür man sie aufgeschlagen hat.
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;

    expect(host.querySelector('.legend')).withContext('Legende steht offen').toBeNull();
    expect(host.querySelector('.legend-toggle')!.getAttribute('aria-expanded')).toBe('false');
    // Die AUSWAHL bleibt sichtbar — sie ist das Bedienelement, nicht die Erklärung.
    expect(host.querySelector('.colour-by select')).not.toBeNull();

    host.querySelector<HTMLButtonElement>('.legend-toggle')!.click();
    fixture.detectChanges();

    expect(host.querySelectorAll('.legend li').length).toBeGreaterThan(0);
    expect(host.querySelector('.legend-toggle')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('blendet Auswahl und Legende aus, wenn die Karte ohne Zubehör gewünscht ist', () => {
    // Die Detailseite zeigt genau EINEN Pin: die Legende erklaert dort nichts, die Auswahl faerbt
    // nichts um — das Bedienfeld verdeckte auf dem Handy aber ein Viertel der kleinen Karte.
    fixture.componentRef.setInput('showChrome', false);
    fixture.detectChanges();
    const chrome = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.map-chrome');

    // Im DOM bleibt es (statischer ViewChild, disableClickPropagation), zu sehen ist es nicht.
    expect(chrome).withContext('Zubehoer aus dem DOM entfernt statt ausgeblendet').not.toBeNull();
    expect(chrome!.hidden).toBeTrue();
    expect(getComputedStyle(chrome!).display).toBe('none');
  });

  /**
   * Leaflet schiebt die Karte selbst, damit ein Popup am Rand ins Bild passt. Meldet man dieses
   * Schieben als neuen Ausschnitt, lädt der Elternteil die Punkte neu — und wirft damit genau das
   * Popup weg, für das die Karte eben gerückt ist.
   */
  it('meldet Leaflets eigenes Rücken für ein Popup NICHT als neuen Ausschnitt', async () => {
    fixture.detectChanges();
    await Promise.resolve();

    let gemeldet = 0;
    component.boundsChanged.subscribe(() => gemeldet++);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map = (component as any).map;

    map.fire('autopanstart');
    map.fire('moveend');
    expect(gemeldet).withContext('das Rücken fürs Popup wurde gemeldet').toBe(0);

    // Die NÄCHSTE echte Bewegung meldet wieder.
    map.fire('moveend');
    expect(gemeldet).toBe(1);
  });

  it('räumt die Karte beim Zerstören ab', () => {
    fixture.detectChanges();
    expect(() => fixture.destroy()).not.toThrow();
  });
  /**
   * Der Punkt zeigt „gemerkt" mit an — vorher unterschied er es GAR NICHT, die Auskunft stand nur
   * im Popup, also erst nach dem Klick auf den Punkt, den man ohne die Auskunft nicht kennt.
   *
   * <p>Getragen wird es vom RING (Farbe UND Dicke), seit die Fuellung die Klasse des gewaehlten
   * Merkmals zeigt. Zwei Kanaele bleiben es damit weiterhin.</p>
   */
  it('hebt gemerkte Turniere auf der Karte hervor', () => {
    const gemerkt = { ...entry('1', 47.8, 13.0), subscribed: true };
    const offen = entry('2', 47.9, 13.1);
    fixture.componentRef.setInput('entries', [gemerkt, offen]);
    fixture.detectChanges();

    const stile = markerStyles(component);
    expect(stile.length).toBe(2);
    const [a, b] = stile;
    expect(a.color).not.toBe(b.color);
    expect(a.weight).not.toBe(b.weight);
  });

  /**
   * Wird im Popup gemerkt, faerbt sich der Punkt SOFORT um — ein Neuladen des Ausschnitts wuerde
   * das offene Popup zuschlagen.
   */
  it('färbt den Punkt nach dem Merken um, ohne neu zu laden', () => {
    const e = entry('1', 47.8, 13.0);
    fixture.componentRef.setInput('entries', [e]);
    fixture.detectChanges();
    const vorher = markerStyles(component)[0].color;

    component.applySubscribed(e, true);

    expect(e.subscribed).toBeTrue();
    // Der RING wechselt; die Fuellung gehoert dem eingefaerbten Merkmal und bleibt.
    expect(markerStyles(component)[0].color).not.toBe(vorher);
  });
});

/** Die Popup-Optionen, mit denen die Punkte gebunden wurden. */
function popupOptions(component: TournamentMapComponent): { minWidth?: number; maxWidth?: number }[] {
  const options: { minWidth?: number; maxWidth?: number }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (component as any).markerLayer?.eachLayer((l: any) => options.push(l.getPopup().options));
  return options;
}

/** Die Klick-Toleranz des Canvas-Renderers, den die Karte bekommen hat. */
function rendererTolerance(component: TournamentMapComponent): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (component as any).map.options.renderer.options.tolerance;
}

/** Die Marker-Optionen inkl. Anzahl der Turniere auf dem Punkt. */
function markerOptions(component: TournamentMapComponent): { count?: number }[] {
  const options: { count?: number }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (component as any).markerLayer?.eachLayer((l: any) => options.push(l.options));
  return options;
}

/** Die gezeichneten Stile der Marker — Leaflet haelt sie in `options`. */
function markerStyles(
  component: TournamentMapComponent,
): { fillColor?: string; weight?: number; color?: string }[] {
  const styles: { fillColor?: string; weight?: number; color?: string }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (component as any).markerLayer?.eachLayer((l: any) => styles.push(l.options));
  return styles;
}

/** Der Hover-Hinweis jedes Markers — gebunden als Funktion (die Texte werden übersetzt). */
function tooltipHtml(component: TournamentMapComponent): string[] {
  const html: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (component as any).markerLayer?.eachLayer((l: any) => html.push(l.getTooltip().getContent()(l)));
  return html;
}
