import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { CalcMembersDialogComponent } from './calc-members-dialog.component';
import { CalcSeriesMember } from './calc-editions.service';

const BOOK = 12;
const URL = `/api/calc-editions/${BOOK}`;

function member(userId: number, username: string, isTester = false): CalcSeriesMember {
  return { userId, username, isTester, createdAt: '2026-09-01T10:00:00Z' };
}

/**
 * Der Dialog ist OnPush und hält seinen Zustand in Feldern. Der renderAfterHttp-Interceptor tickt nur
 * die App (`appRef.tick()`), das überspringt eine unmarkierte OnPush-Ansicht — ohne eigene Markierung
 * nach jeder HTTP-Antwort blieben Ladebalken, leere Liste und gesperrte Knöpfe stehen. Die Tests
 * arbeiten deshalb mit dem ECHTEN OnPush-Fixture: `fixture.detectChanges()` zeichnet nur neu, wenn
 * die Komponente sich selbst markiert hat.
 */
describe('CalcMembersDialogComponent (OnPush zeichnet nach HTTP neu)', () => {
  let http: HttpTestingController;
  let warn: jasmine.Spy;
  let quick: jasmine.Spy;

  function create() {
    const fixture = TestBed.createComponent(CalcMembersDialogComponent);
    fixture.detectChanges();          // erster Lauf: busy = true, Liste leer
    return fixture;
  }

  /** Die drei Ladeanfragen eines reload(): Mitglieder (kritisch) + Ausgaben/Sichten (best effort). */
  function flushReload(members: CalcSeriesMember[]): void {
    http.expectOne(`${URL}/members`).flush(members);
    http.expectOne(`${URL}/manage`).flush([
      { id: 1, bookId: BOOK, chapter: 'KW1', publishAt: '2026-09-01T00:00:00Z', released: true },
      { id: 2, bookId: BOOK, chapter: 'KW2', publishAt: '2026-09-08T00:00:00Z', released: true },
    ]);
    http.expectOne(`${URL}/views`).flush([
      { editionId: 1, chapter: 'KW1', userId: 1, username: 'anna', viewedAt: '2026-09-02T00:00:00Z' },
    ]);
  }

  const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');

  beforeEach(async () => {
    warn = jasmine.createSpy('warn');
    quick = jasmine.createSpy('quick');
    await TestBed.configureTestingModule({
      imports: [CalcMembersDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: { bookId: BOOK } },
        { provide: SnackbarService, useValue: { warn, quick } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('zeigt die geladenen Mitglieder samt „Gesehen"-Zähler und gibt die Eingabe frei', () => {
    const fixture = create();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('mat-progress-bar')).not.toBeNull();

    flushReload([member(1, 'anna'), member(2, 'bert', true)]);
    fixture.detectChanges();

    expect(el.querySelector('mat-progress-bar')).toBeNull();
    const names = Array.from(el.querySelectorAll('.member .name')).map(n => n.textContent!.trim());
    expect(names).toEqual(['anna', 'bert']);
    // Zähler aus forkJoin (Ausgaben + Sichten): ohne Übersetzungen steht dort der Schlüssel.
    expect(el.querySelectorAll('.seen').length).toBe(2);
    expect((el.querySelector('.add-row input') as HTMLInputElement).disabled).toBeFalse();
  });

  // d8-rk-serien-verteiler-hinweis-lang-klein: ein Satz sichtbar, der Rest hinter dem ? (Grundsatz 2); Hinweis im Ton von
  // mat-hint, 0,85 rem statt 12 px (DESIGN 5.6).
  it('d8: Hinweis = ein Satz + ?-Symbol mit den Einzelheiten', async () => {
    const fixture = create();
    flushReload([]);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);
    try {
      const hint = el.querySelector<HTMLElement>('p.hint')!;
      expect(hint.textContent).toContain('calc.series.membersHint');
      expect(hint.querySelector('app-help-hint button')!.getAttribute('aria-label')).toBe('calc.series.membersHelp');
      expect(parseFloat(getComputedStyle(hint).fontSize)).toBeGreaterThan(12);
      const probe = document.createElement('span');
      probe.style.color = 'var(--mat-sys-on-surface-variant)';
      el.appendChild(probe);
      expect(getComputedStyle(hint).color).toBe(getComputedStyle(probe).color);
    } finally { el.remove(); }
    for (const code of ['de', 'en', 'hr', 'hu']) {
      let json: { calc: { series: { membersHint: string; membersHelp: string } } } | null = null;
      for (const url of [`/i18n/${code}.json`, `/base/i18n/${code}.json`]) {
        const res = await fetch(url);
        if (res.ok) { json = await res.json(); break; }
      }
      const visible = json!.calc.series.membersHint;
      expect(visible.split(/[.!?](\s|$)/).filter(x => x && x.trim()).length).withContext(code).toBe(1);
      expect(json!.calc.series.membersHelp.length).withContext(code).toBeGreaterThan(20);
    }
  });

  it('zeigt „keine Mitglieder", wenn die Liste leer ist', () => {
    const fixture = create();
    flushReload([]);
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('calc.series.noMembers');
  });

  it('nimmt ein hinzugefügtes Mitglied in die Liste auf und leert die Eingabe', async () => {
    const fixture = create();
    flushReload([member(1, 'anna')]);
    fixture.detectChanges();

    fixture.componentInstance.newUsername = 'carla';
    fixture.componentInstance.add();
    http.expectOne(r => r.method === 'PUT' && r.url === `${URL}/members`).flush(member(3, 'carla'));
    flushReload([member(1, 'anna'), member(3, 'carla')]);
    fixture.detectChanges();
    await fixture.whenStable();

    const el: HTMLElement = fixture.nativeElement;
    expect(quick).toHaveBeenCalled();
    const names = Array.from(el.querySelectorAll('.member .name')).map(n => n.textContent!.trim());
    expect(names).toEqual(['anna', 'carla']);
    expect((el.querySelector('.add-row input') as HTMLInputElement).value).toBe('');
  });

  it('stellt das Tester-Häkchen zurück, wenn das Speichern scheitert', () => {
    // mat-slide-toggle kippt beim Klick SELBST um. Das Nachladen hilft nicht: `track m.userId`
    // behält die Zeile, `m.isTester` bleibt false, Angular schreibt [checked] also nicht neu.
    const fixture = create();
    flushReload([member(1, 'anna', false)]);
    fixture.detectChanges();
    const toggleEl = fixture.debugElement.query(By.css('.member mat-slide-toggle'));
    const toggle = toggleEl.componentInstance as MatSlideToggle;

    (toggleEl.nativeElement.querySelector('button') as HTMLButtonElement).click();
    expect(toggle.checked).toBeTrue();
    http.expectOne(r => r.method === 'PUT' && r.url === `${URL}/members`)
      .flush('x', { status: 500, statusText: 'Server Error' });
    flushReload([member(1, 'anna', false)]);
    fixture.detectChanges();

    expect(warn).toHaveBeenCalled();
    expect(toggle.checked).toBeFalse();
    expect(toggleEl.nativeElement.querySelector('button').getAttribute('aria-checked')).toBe('false');
  });

  it('gibt nach einem gescheiterten Laden die Eingabe wieder frei', () => {
    const fixture = create();
    http.expectOne(`${URL}/members`).flush('x', { status: 500, statusText: 'Server Error' });
    http.expectOne(`${URL}/manage`).flush([]);
    http.expectOne(`${URL}/views`).flush([]);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(warn).toHaveBeenCalled();
    expect(el.querySelector('mat-progress-bar')).toBeNull();
    expect((el.querySelector('.add-row input') as HTMLInputElement).disabled).toBeFalse();
  });

  it('meldet beim Hinzufügen „Nutzer nicht gefunden" (404) getrennt vom allgemeinen Fehler und behält die Eingabe', () => {
    // Codereview F3-026: wer einen Namen vertippt, soll das erfahren — kein stilles Nichts, kein
    // generisches „Speichern fehlgeschlagen". Die Eingabe bleibt stehen, damit man sie korrigieren kann.
    const fixture = create();
    flushReload([member(1, 'anna')]);
    fixture.detectChanges();
    const c = fixture.componentInstance;

    c.newUsername = '  karla ';
    c.newIsTester = true;
    c.add();
    const put = http.expectOne(r => r.method === 'PUT' && r.url === `${URL}/members`);
    expect(put.request.body).toEqual({ username: 'karla', isTester: true });
    put.flush('x', { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(warn).toHaveBeenCalledOnceWith('calc.series.userNotFound');
    expect(c.newUsername).toBe('  karla ');
    expect(c.busy).toBeFalse();
    expect((fixture.nativeElement.querySelector('.add-row input') as HTMLInputElement).disabled).toBeFalse();

    c.add();
    http.expectOne(r => r.method === 'PUT' && r.url === `${URL}/members`)
      .flush('x', { status: 500, statusText: 'Server Error' });
    expect(warn).toHaveBeenCalledWith('calc.series.saveFailed');
    expect(quick).not.toHaveBeenCalled();             // kein „hinzugefügt" und kein Nachladen
  });
  it('d14: gesperrtes „Hinzufügen“ nennt unter dem Feld den Grund', () => {
    const fixture = create();
    flushReload([]);
    fixture.detectChanges();
    const hint = () => (fixture.nativeElement as HTMLElement).querySelector('.add-row mat-hint')?.textContent?.trim();
    expect(hint()).toBe('calc.series.usernameRequired');
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.add-row input')!;
    input.value = 'anna';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(hint()).toBeUndefined();
  });

  it('Handy: kein Überlauf — Feld oben voll breit, Tester links, „Hinzufügen“ rechts (d7-rk-verteiler-tester-rand)', () => {
    const fixture = create();
    flushReload([]);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);
    el.style.display = 'block';
    el.style.width = '300px';
    try {
      const content = el.querySelector<HTMLElement>('mat-dialog-content')!;
      expect(getComputedStyle(content).minWidth).not.toBe('380px');
      const row = el.querySelector<HTMLElement>('.add-row')!;
      expect(getComputedStyle(row).display).toBe('grid');
      const rowBox = row.getBoundingClientRect();
      const field = row.querySelector<HTMLElement>('.grow')!.getBoundingClientRect();
      const toggle = row.querySelector<HTMLElement>('mat-slide-toggle')!.getBoundingClientRect();
      const add = row.querySelector<HTMLElement>(':scope > button')!.getBoundingClientRect();   // nicht der Schalter-Knopf im Toggle
      expect(Math.round(field.width)).toBe(Math.round(rowBox.width));
      expect(toggle.top).toBeGreaterThanOrEqual(field.bottom - 1);
      expect(Math.round(add.top)).toBeLessThanOrEqual(Math.round(toggle.bottom));   // gleiche Zeile
      expect(add.right).toBeLessThanOrEqual(rowBox.right + 0.5);
      expect(toggle.left).toBeLessThan(add.left);
    } finally {
      el.remove();
    }
  });
});
