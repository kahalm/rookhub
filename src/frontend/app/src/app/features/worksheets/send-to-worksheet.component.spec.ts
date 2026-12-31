import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { SendToWorksheetComponent } from './send-to-worksheet.component';
import { WorksheetSummary } from './worksheet.service';

const summary = (over: Partial<WorksheetSummary> = {}): WorksheetSummary => ({
  id: 1, name: '', isClipboard: false, perPage: 6, itemCount: 0, themes: [], shareToken: null,
  createdAt: '', updatedAt: '', ...over,
});

/**
 * Mit dem ECHTEN WorksheetService (nur HTTP gestubbt): geprüft wird, was der Nutzer im aufgeklappten
 * Menü sieht — Zwischenablage zuerst, dann die benannten Blätter — und dass erneutes Aufklappen die
 * Liste aus dem Service-Gedächtnis nimmt statt jedes Mal anzufragen.
 */
describe('SendToWorksheetComponent', () => {
  let http: HttpTestingController;
  let snackbar: { warn: jasmine.Spy; info: jasmine.Spy };

  beforeEach(async () => {
    snackbar = { warn: jasmine.createSpy('warn'), info: jasmine.createSpy('info') };
    await TestBed.configureTestingModule({
      imports: [SendToWorksheetComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } },
        { provide: SnackbarService, useValue: snackbar },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    document.querySelectorAll('.cdk-overlay-container').forEach(c => c.innerHTML = '');
    TestBed.resetTestingModule();
  });

  function render(newName?: string | null) {
    const fixture = TestBed.createComponent(SendToWorksheetComponent);
    fixture.componentRef.setInput('asButton', true);   // eigenständiger Knopf: kein umgebendes <mat-menu> nötig
    if (newName !== undefined) fixture.componentRef.setInput('newName', newName);
    fixture.detectChanges();
    const picked: (number | null)[] = [];
    fixture.componentInstance.pick.subscribe(v => picked.push(v));
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.cdk-overlay-container [mat-menu-item]'));
    const openMenu = () => { trigger.click(); fixture.detectChanges(); };
    return { fixture, picked, items, openMenu };
  }

  it('d15: als Menüzeile am Handy eine Fläche mit dem ⋮-Menü (nav-submenu), am eigenen Knopf nicht', () => {
    for (const asButton of [false, true]) {
      const fixture = TestBed.createComponent(SendToWorksheetComponent);
      fixture.componentRef.setInput('asButton', asButton);
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.match('/api/worksheets').forEach(r => r.flush([]));
      const panels = document.querySelectorAll('.cdk-overlay-container .mat-mdc-menu-panel');
      expect(panels[panels.length - 1].classList.contains('nav-submenu')).withContext(`asButton ${asButton}`).toBe(!asButton);
      fixture.destroy();
    }
  });

  it('labeled: beschrifteter Hauptknopf mit demselben Ziel-Menü', () => {
    const fixture = TestBed.createComponent(SendToWorksheetComponent);
    fixture.componentRef.setInput('asButton', true);
    fixture.componentRef.setInput('labeled', true);
    fixture.componentRef.setInput('labelKey', 'worksheets.send.selection');
    fixture.detectChanges();
    const trigger = fixture.nativeElement.querySelector('button.stw-labeled') as HTMLButtonElement;
    expect(trigger).withContext('beschrifteter Knopf').not.toBeNull();
    expect(trigger.textContent).toContain('worksheets.send.selection');
    trigger.click();
    fixture.detectChanges();
    http.expectOne('/api/worksheets').flush([]);
    fixture.detectChanges();
    expect(document.querySelectorAll('.cdk-overlay-container [mat-menu-item]').length).toBe(1);   // Zwischenablage
  });

  it('lädt die Ziele erst beim Aufklappen: Zwischenablage zuerst, dann die benannten Blätter ohne die Ablage', () => {
    const { fixture, items, openMenu, picked } = render();
    http.expectNone('/api/worksheets');                 // nur die Kurs-Seite geöffnet: keine Anfrage

    openMenu();
    http.expectOne('/api/worksheets').flush([
      summary({ id: 9, isClipboard: true, itemCount: 4 }),
      summary({ id: 1, name: 'Taktik', itemCount: 3 }),
      summary({ id: 2, name: 'Endspiele', itemCount: 0 }),
    ]);
    fixture.detectChanges();

    const labels = items().map(b => b.textContent!.replace(/\s+/g, ' ').trim());
    expect(labels.length).toBe(3);
    expect(labels[0]).toContain('worksheets.clipboard');
    expect(labels[1]).toContain('Taktik');
    expect(labels[1]).toContain('3');
    expect(labels[2]).toContain('Endspiele');

    items()[0].click();
    expect(picked).toEqual([null]);                     // null = Zwischenablage
  });

  it('nimmt beim zweiten Aufklappen die Liste aus dem Gedächtnis und meldet die Blatt-ID', () => {
    const { fixture, items, openMenu, picked } = render();
    openMenu();
    http.expectOne('/api/worksheets').flush([summary({ id: 7, name: 'Taktik', itemCount: 1 })]);
    fixture.detectChanges();
    items()[1].click();                                 // schließt das Menü
    fixture.detectChanges();

    openMenu();                                         // http.verify() meldet eine zweite Anfrage
    fixture.detectChanges();
    expect(items().length).toBe(2);
    items()[1].click();

    expect(picked).toEqual([7, 7]);
  });

  it('ohne Zielliste (Fehler) bleibt die Zwischenablage wählbar', () => {
    const { fixture, items, openMenu, picked } = render();
    openMenu();
    http.expectOne('/api/worksheets').flush('x', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(items().length).toBe(1);
    expect(fixture.componentInstance.named).toEqual([]);
    items()[0].click();
    expect(picked).toEqual([null]);
  });

  it('mit newName steht „Neu: <Name>“ direkt unter der Zwischenablage; Klick legt das Blatt an und meldet dessen ID', () => {
    const { fixture, items, openMenu, picked } = render('  Läuferendspiele  ');
    openMenu();
    http.expectOne('/api/worksheets').flush([summary({ id: 7, name: 'Taktik', itemCount: 1 })]);
    fixture.detectChanges();

    const labels = items().map(b => b.textContent!.replace(/\s+/g, ' ').trim());
    expect(labels.length).toBe(3);
    expect(labels[0]).toContain('worksheets.clipboard');
    expect(labels[1]).toContain('worksheets.send.newNamed');
    expect(labels[2]).toContain('Taktik');

    items()[1].click();
    const req = http.expectOne(r => r.method === 'POST' && r.url === '/api/worksheets');
    expect(req.request.body.name).toBe('Läuferendspiele');
    req.flush({ ...summary({ id: 42, name: 'Läuferendspiele' }), items: [] });
    expect(picked).toEqual([42]);
    expect(fixture.componentInstance.creating).toBeFalse();

    // Zielliste ist veraltet: nächstes Aufklappen holt sie neu (sonst fehlte das neue Blatt im Menü).
    fixture.detectChanges();
    openMenu();
    http.expectOne(r => r.method === 'GET' && r.url === '/api/worksheets').flush([
      summary({ id: 7, name: 'Taktik', itemCount: 1 }), summary({ id: 42, name: 'Läuferendspiele', itemCount: 0 }),
    ]);
    fixture.detectChanges();
    expect(fixture.componentInstance.named.map(w => w.id)).toEqual([7, 42]);
  });

  it('ohne bzw. mit leerem newName gibt es keinen „Neu“-Eintrag', () => {
    const { fixture, items, openMenu } = render('   ');
    openMenu();
    http.expectOne('/api/worksheets').flush([]);
    fixture.detectChanges();
    expect(items().length).toBe(1);
    expect(items()[0].textContent).toContain('worksheets.clipboard');
  });

  it('scheitert das Anlegen, kommt die Fehlermeldung und kein pick', () => {
    const { fixture, items, openMenu, picked } = render('Kapitel 3');
    openMenu();
    http.expectOne('/api/worksheets').flush([]);
    fixture.detectChanges();
    items()[1].click();
    http.expectOne(r => r.method === 'POST').flush('x', { status: 500, statusText: 'Server Error' });
    expect(picked).toEqual([]);
    expect(snackbar.warn).toHaveBeenCalled();
    expect(fixture.componentInstance.creating).toBeFalse();
  });
});
