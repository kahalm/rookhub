import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { setEinkActive } from '@rh/core/eink';
import { expectEdgeInFront, expectEinkDialog } from '@rh/testing/eink-dialog';
import { inFrame } from '@rh/testing/phone-frame';
import { useRealTranslations } from '@rh/testing/real-translations';
import { ReportEntryDialogComponent } from './report-entry-dialog.component';
import { DirectoryEntry } from './tournament-directory.model';

function entry(over: Partial<DirectoryEntry> = {}): DirectoryEntry {
  return {
    id: '1405166', chessResultsId: '1405166', name: 'Frauenbundesliga', federation: 'AUT',
    state: 'Tirol',
    startDate: '2026-11-14', endDate: '2027-03-15', location: 'Mayrhofen, St.Veit',
    timeControl: '90 min', speed: 'Standard', organizer: null, director: null, chiefArbiter: null,
    rounds: 7, playerCount: 40, lat: 47.16, lon: 11.86, geoSource: 'City',
    geoPlaceName: 'St. Veit in Defereggen', distanceKm: null, cancelled: false, subscribed: false,
    groupSize: 1, groups: [], venues: [], kind: 'Team', isLeague: true,
    ageGroups: [], gender: 'Female', ignored: false, roundDates: [], sources: [], ...over,
  };
}

/**
 * „Falsches Event melden". Der eigentliche Gewinn sind nicht die Korrekturfelder, sondern die
 * zwei Lern-Fragen: Alter und Publikum stehen nur im Namen, und diese Namen sind regional.
 */
describe('ReportEntryDialogComponent', () => {
  let http: HttpTestingController;
  let closed: jasmine.Spy;

  function setup(over: Partial<DirectoryEntry> = {}) {
    closed = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [ReportEntryDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: closed } },
        { provide: MAT_DIALOG_DATA, useValue: { entry: entry(over) } },
      ],
    });
    const fixture = TestBed.createComponent(ReportEntryDialogComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  afterEach(() => TestBed.resetTestingModule());

  // d8-t-dialog-scroll-hint-fehlt / d8-t-melden-dialog-hilfetext-kontrast
  it('Inhalt mit Weiterscroll-Schatten, Erklärtext im Ton von mat-hint', () => {
    setup();
    const fixture = TestBed.createComponent(ReportEntryDialogComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('mat-dialog-content')?.classList).toContain('rh-scroll-hint');
    const hint = el.querySelector('.learn-hint') as HTMLElement;
    const probe = document.createElement('span');
    probe.style.color = 'var(--mat-sys-on-surface-variant)';
    el.appendChild(probe);
    expect(getComputedStyle(hint).color).toBe(getComputedStyle(probe).color);
  });

  // d15-t-melden-dialogtitel-eingerueckt, d15-t-melden-hilfezeichen-allein
  it('Titel beginnt ohne Leerraum, das ? hängt mit U+00A0 am letzten Wort', () => {
    setup();
    const fixture = TestBed.createComponent(ReportEntryDialogComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    for (const sel of ['h2[mat-dialog-title]', 'h3.learn']) {
      expect(el.querySelector(sel)!.textContent).withContext(sel).toMatch(/^\S/);
      expect(el.querySelector(sel + ' .rh-nowrap > app-help-hint')).withContext(sel).not.toBeNull();
      expect(el.querySelector(sel + ' .rh-nowrap')!.textContent!.startsWith('\xa0')).withContext(sel).toBeTrue();
    }
  });

  it('E-Ink: der Kasten „Aktuell gespeichert“ hat einen Rahmen (d15-t-melden-eink-kasten-ohne-rahmen)', () => {
    setup();
    const fixture = TestBed.createComponent(ReportEntryDialogComponent);
    fixture.detectChanges();
    const box = fixture.nativeElement.querySelector('.current') as HTMLElement;
    document.documentElement.classList.add('eink');
    try { expect(parseFloat(getComputedStyle(box).borderTopWidth)).toBeGreaterThan(0); }
    finally { document.documentElement.classList.remove('eink'); }
  });

  it('E-Ink, 480 × 640: Einleitung so nah am Titel wie sonst, Linie über den Knöpfen durchgehend, Kante vor dem Inhalt (d16)', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })] });
    await useRealTranslations('de');
    const ref = TestBed.inject(MatDialog).open(ReportEntryDialogComponent, { width: '560px', maxWidth: '94vw', data: { entry: entry() } });
    ref.componentRef!.changeDetectorRef.detectChanges();
    await new Promise(r => setTimeout(r));   // Material setzt die Klasse „mit Knöpfen“ erst danach
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const lead = (root: HTMLElement) => root.querySelector('.lead')!.getBoundingClientRect().top - root.querySelector('.mat-mdc-dialog-title')!.getBoundingClientRect().bottom;
    try {
      const before = inFrame(overlay, 480, lead, 640);
      setEinkActive(true);
      inFrame(overlay, 480, root => {
        expect(lead(root)).toBeCloseTo(before, 1);
        expectEinkDialog(root, 640);
        expectEdgeInFront(root.querySelector('.mat-mdc-dialog-content')!);
      }, 640);
    } finally { setEinkActive(false); ref.close(); await new Promise(r => setTimeout(r)); }
  });

  /** Ein Knopfdruck ohne ein Wort ist eine gueltige Meldung („hier stimmt was nicht"). */
  it('sendet auch ohne jede Eingabe', () => {
    const component = setup();

    component.send();

    const req = http.expectOne('/api/tournament-directory/1405166/report');
    expect(req.request.body).toEqual({ message: null, namePattern: null, sourceLink: null });
    req.flush(null);

    expect(closed).toHaveBeenCalledWith(true);
    http.verify();
  });

  /**
   * Was der Dialog schickt, ist ein Satz Freitext plus die zwei Lern-Antworten. Strukturierte
   * Korrekturfelder (Ort, Art, Klasse, Bedenkzeit, Liga) standen hier einmal und sind wieder
   * weg: sie verlangten vom Melder die interne Wertetabelle und machten aus einer Rueckmeldung
   * ein Formular.
   */
  it('schickt Freitext und die beiden Lern-Antworten mit', () => {
    const component = setup();
    component.message = 'Gespielt wird in St. Veit an der Glan.';
    component.namePattern = 'Schachrallye = immer Nachwuchs';
    component.sourceLink = 'https://www.tiroler-schachverband.at/jugend';

    component.send();

    const body = http.expectOne('/api/tournament-directory/1405166/report').request.body;
    expect(body).toEqual({
      message: 'Gespielt wird in St. Veit an der Glan.',
      namePattern: 'Schachrallye = immer Nachwuchs',
      sourceLink: 'https://www.tiroler-schachverband.at/jugend',
    });
  });

  /**
   * Der IST-Stand steht mit im Dialog. Ohne ihn meldet jemand einen Ort, der schon so
   * gespeichert ist: auf der Seite steht nur der Ortstext von chess-results, nicht das Ergebnis
   * der Verortung.
   */
  it('zeigt den gespeicherten Stand an', () => {
    const component = setup();

    expect(component.summary).toContain('St. Veit in Defereggen');
  });

  // d9-t-melden-aktuell-gespeichert-ligen-ausblenden: der Zustand heißt „Liga“, nicht der Filterschalter „Ligen ausblenden“
  it('nennt eine Liga im gespeicherten Stand „Liga“, nicht „Ligen ausblenden“', () => {
    const component = setup();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { tournamentDirectory: { hideLeagues: 'Ligen ausblenden', report: { league: 'Liga' } } });
    translate.use('de');

    expect(component.summary.split(' · ')).toContain('Liga');
    expect(component.summary).not.toContain('ausblenden');
  });

  it('lässt den Dialog nach einem Fehlschlag offen', () => {
    const component = setup();

    component.send();
    http.expectOne('/api/tournament-directory/1405166/report')
      .flush(null, { status: 500, statusText: 'Server Error' });

    expect(component.failed()).toBeTrue();
    expect(closed).not.toHaveBeenCalled();
  });

  // UI-Sweep 2026-11-10 (d10-t-melden-dialog-einleitung-absatz + d10-t-gerade-anfuehrungszeichen-melden)
  it('Einleitung und Lern-Hinweis je ein Satz, die Erklärungen hinter ? am Titel und an „Zwei Angaben …“ (d10)', async () => {
    setup();
    const fixture = TestBed.createComponent(ReportEntryDialogComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[mat-dialog-title] app-help-hint button')!.getAttribute('aria-label'))
      .toBe('tournamentDirectory.report.leadMore');
    expect(el.querySelector('h3.learn app-help-hint button')!.getAttribute('aria-label'))
      .toBe('tournamentDirectory.report.namePatternMore');
    const load = async (lang: string) =>
      (await (await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`))).json())
        .tournamentDirectory.report;
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      const r = await load(lang);
      for (const key of ['lead', 'namePattern']) {
        const sentences = (r[key] as string).split(/[.!?](\s|$)/).filter(x => x && x.trim());
        expect(sentences.length).withContext(`${lang}.${key}: ein Satz`).toBe(1);
      }
      for (const key of ['lead', 'leadMore', 'namePattern', 'namePatternMore']) {
        expect(r[key]).withContext(`${lang}.${key}`).not.toContain('"');
      }
      // d16-t-melden-zwei-fragen-nur-eine: darunter stehen eine Frage und ein Linkfeld
      expect(r.learnTitle).withContext(lang).not.toMatch(/Frage|question|pitanj|kérdés/i);
      // d13-t-melden-dialog-feldbeschriftung-abgeschnitten: Feldnamen kurz genug für das Handy
      for (const key of ['message', 'namePatternLabel', 'sourceLinkLabel']) {
        expect((r[key] as string).length).withContext(`${lang}.${key}`).toBeLessThanOrEqual(24);
      }
    }
  });

  // UI-Sweep 2026-12-14 (d13-t-melden-dialog-feldbeschriftung-abgeschnitten)
  it('Fragen stehen als umbrechender Text, die Felder tragen kurze Namen (d13)', () => {
    setup();
    const fixture = TestBed.createComponent(ReportEntryDialogComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const labels = [...el.querySelectorAll('mat-label')].map(l => l.textContent!.trim());
    expect(labels).toEqual(['message', 'namePatternLabel', 'sourceLinkLabel'].map(k => 'tournamentDirectory.report.' + k));
    expect(el.querySelector('.learn-hint')!.textContent).toContain('tournamentDirectory.report.namePattern');
    expect(el.querySelector('mat-hint')!.textContent).toContain('tournamentDirectory.report.sourceLink');
  });
});
