import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { AdminLeagueUploadsComponent, LeagueUploadBatch, leagueHubScanUrl } from './admin-league-uploads.component';
import { effectiveBackground, setDarkTheme, textContrast } from '../../../testing/contrast';
import { useRealTranslations } from '../../../testing/real-translations';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { of } from 'rxjs';

describe('AdminLeagueUploadsComponent', () => {
  let fixture: ComponentFixture<AdminLeagueUploadsComponent>;
  let http: HttpTestingController;
  let asked: string[];
  let answer: boolean;
  let snack: jasmine.SpyObj<SnackbarService>;

  beforeEach(() => {
    asked = [];
    answer = true;
    snack = jasmine.createSpyObj('SnackbarService', ['success', 'warn']);
    TestBed.configureTestingModule({
      imports: [AdminLeagueUploadsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: SnackbarService, useValue: snack },
        { provide: ConfirmService, useValue: { ask: (key: string) => { asked.push(key); return of(answer); } } }],
    });
    fixture = TestBed.createComponent(AdminLeagueUploadsComponent);
    http = TestBed.inject(HttpTestingController);
  });

  it('listet die Stapel, anonym als Teilen-Link, und löscht nach Rückfrage', async () => {
    fixture.detectChanges();
    http.expectOne('/api/admin/league-uploads').flush([
      { id: 3, createdAt: '2026-10-04T18:00:00Z', finishedAt: '2026-10-04T18:05:00Z', user: null, viaShare: true, files: 12, bytes: 3 * 1048576, comment: 'Runde 3' },
      { id: 2, createdAt: '2026-10-04T17:00:00Z', finishedAt: null, user: 'mitglied', viaShare: false, files: 1, bytes: 1048576, comment: null },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr'));
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('admin.uploads.viaShare');
    expect(rows[0].textContent).toMatch(/3[.,]0\sMB/);
    expect(rows[1].textContent).toContain('mitglied');
    expect(rows[1].textContent).toContain('admin.uploads.open');

    const p = fixture.componentInstance.remove(fixture.componentInstance.rows()![0]);
    await Promise.resolve();
    const req = http.expectOne('/api/admin/league-uploads/3');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
    await p;
    expect(fixture.componentInstance.rows()!.map(r => r.id)).toEqual([2]);
  });

  const batch: LeagueUploadBatch = {
    id: 3, createdAt: '2026-11-08T10:00:00Z', finishedAt: '2026-11-08T10:01:00Z', user: 'kahalm', viaShare: false, files: 2,
    bytes: 1048576, comment: 'Blatt 1+2', downloadName: 'kahalm-2026-11-08', readQueuedAt: null, readScanIds: null,
  };

  async function loaded(rows: LeagueUploadBatch[] = [batch]): Promise<void> {
    fixture.detectChanges();
    http.expectOne('/api/admin/league-uploads').flush(rows);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('Einlesen als eine Partie: fragt nach, schickt die Art, vermerkt die Einlesungen in der Zeile mit Link', async () => {
    await loaded();
    const c = fixture.componentInstance;
    const p = c.read(c.rows()![0], 'one');
    await Promise.resolve();
    const req = http.expectOne('/api/admin/league-uploads/3/read');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ mode: 'one' });
    req.flush({ scanIds: [812], skipped: 0, queuedAt: '2026-11-08T12:00:00Z' });
    await p;
    expect(asked).toEqual(['admin.uploads.readConfirmOne']);
    expect(c.rows()![0].readScanIds).toEqual([812]);
    expect(snack.success.calls.mostRecent().args[0]).toBe('admin.uploads.readQueuedOne');
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector('.read-mark a') as HTMLAnchorElement;
    expect(link.textContent).toContain('#812');
    expect(link.href).toContain('/verein/formular/812');
  });

  it('schon eingelesen (409): zweite Rückfrage, dann mit force; abgelehnt → kein zweiter Aufruf', async () => {
    await loaded();
    const c = fixture.componentInstance;
    let p = c.read(c.rows()![0], 'each');
    await Promise.resolve();
    http.expectOne('/api/admin/league-uploads/3/read').flush(
      { reason: 'alreadyQueued', queuedAt: '2026-11-08T11:00:00Z', scanIds: [800] }, { status: 409, statusText: 'Conflict' });
    await new Promise(r => setTimeout(r));
    const forced = http.expectOne('/api/admin/league-uploads/3/read');
    expect(forced.request.body).toEqual({ mode: 'each', force: true });
    forced.flush({ scanIds: [813, 814], skipped: 1, queuedAt: '2026-11-08T12:00:00Z' });
    await p;
    expect(asked).toEqual(['admin.uploads.readConfirmEach', 'admin.uploads.readAgain']);
    expect(c.rows()![0].readScanIds).toEqual([813, 814]);
    // Zwei Einlesungen in der Mehrzahl, eine übersprungene Datei in der Einzahl (DESIGN 5.13).
    expect(snack.success.calls.mostRecent().args[0]).toBe('admin.uploads.readQueued admin.uploads.readSkippedOne');

    asked = [];
    p = c.read(c.rows()![0], 'each');
    await Promise.resolve();
    http.expectOne('/api/admin/league-uploads/3/read').flush(
      { reason: 'alreadyQueued', queuedAt: '2026-11-08T12:00:00Z', scanIds: [813, 814] }, { status: 409, statusText: 'Conflict' });
    answer = false;
    await p;
    http.expectNone('/api/admin/league-uploads/3/read');
    expect(asked.length).toBe(2);
  });

  it('meldet den Grund einer Absage', async () => {
    await loaded();
    const c = fixture.componentInstance;
    const p = c.read(c.rows()![0], 'one');
    await Promise.resolve();
    http.expectOne('/api/admin/league-uploads/3/read').flush({ reason: 'tooManyPages' }, { status: 400, statusText: 'Bad Request' });
    await p;
    expect(snack.warn).toHaveBeenCalledWith('admin.uploads.readErrors.tooManyPages');
  });

  it('„Eine Partie" ist bei mehr als drei Bildern gesperrt, mit Grund', async () => {
    await loaded([{ ...batch, files: 4 }]);
    (fixture.nativeElement.querySelector('td.acts button') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-item')) as HTMLButtonElement[];
    expect(items.length).toBe(2);
    expect(items[0].disabled).toBeTrue();
    expect(items[0].textContent).toContain('admin.uploads.readOneTooMany');
    expect(items[1].disabled).toBeFalse();
    // d15-rk-menue-sperrgrund-zu-blass: Materials 38 % Deckkraft trifft den Grund nicht mehr
    expect(getComputedStyle(items[0]).opacity).toBe('1');
    expect(getComputedStyle(items[1]).opacity).toBe('1');
    const why = items[0].querySelector('.why')!;
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      try { expect(textContrast(why)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5); } finally { setDarkTheme(was); }
    }
  });

  // Wunsch 2026-11-08: „da wär auch ein Erledigt-Knopf gut (markiert als erledigt)"
  it('„Erledigt" markiert ohne Rückfrage, dämpft die Zeile; „Wieder öffnen" nimmt es zurück', async () => {
    fixture.detectChanges();
    http.expectOne('/api/admin/league-uploads').flush([
      { id: 3, createdAt: '2026-11-08T18:16:00Z', finishedAt: '2026-11-08T18:16:01Z', user: 'claude-prod', viaShare: false, files: 2, bytes: 700000, comment: null },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('.done-btn') as HTMLButtonElement).click();
    const put = http.expectOne('/api/admin/league-uploads/3/done');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({ done: true });
    put.flush({ doneAt: '2026-11-08T19:00:00Z' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(asked).toEqual([]);
    expect(el.querySelector('tbody tr')!.classList).toContain('done');
    expect(el.querySelector('.done-mark')).not.toBeNull();
    expect(el.querySelector('.done-btn')!.textContent).toContain('admin.uploads.reopen');

    (el.querySelector('.done-btn') as HTMLButtonElement).click();
    const back = http.expectOne('/api/admin/league-uploads/3/done');
    expect(back.request.body).toEqual({ done: false });
    back.flush({ doneAt: null });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('tbody tr')!.classList).not.toContain('done');
    expect(el.querySelector('.done-mark')).toBeNull();
  });

  it('d12-rk-admin-uploads-ohne-titel: Überschrift, ein Satz Einleitung, Rest hinter dem ?', async () => {
    await loaded();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2')?.textContent).toContain('admin.uploads.title');
    expect(el.querySelector('p.intro')?.textContent).toContain('admin.uploads.intro');
    expect(el.querySelector('p.intro app-help-hint')).not.toBeNull();
  });

  it('LeagueHub-Adresse der Einlesung aus der RookHub-Adresse', () => {
    expect(leagueHubScanUrl(5, 'https://rookhub.oberschmid.homes')).toBe('https://leaguehub.oberschmid.homes/verein/formular/5');
    expect(leagueHubScanUrl(5, 'http://rookhub-dev.oberschmid.homes')).toBe('http://leaguehub-dev.oberschmid.homes/verein/formular/5');
    expect(leagueHubScanUrl(5, 'https://rookhub.org', false)).toBe('https://leaguehub.oberschmid.homes/verein/formular/5');
    expect(leagueHubScanUrl(5, 'https://rookhub.org', true)).toBe('https://league.rookhub.org/verein/formular/5');
  });

  const doneBatch: LeagueUploadBatch = { ...batch, club: 'Testverein', doneAt: '2026-11-08T19:00:00Z', readQueuedAt: '2026-11-08T12:00:00Z', readScanIds: [101, 102] };

  // d15-rk-admin-uploads-tabelle-schmal-abgeschnitten
  for (const width of [390, 820]) {
    it(`${width} px: Karten statt Tabelle, alle Aktionen im sichtbaren Bereich`, async () => {
      await loaded([doneBatch, { ...batch, id: 4, files: 4, finishedAt: null }]);
      const el = fixture.nativeElement as HTMLElement;
      el.style.cssText = `display: block; width: ${width}px`;
      expect(el.querySelector('.tbl-wrap')!.getBoundingClientRect().height).toBe(0);
      expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
      const right = el.getBoundingClientRect().right;
      const cards = Array.from(el.querySelectorAll('.up-card'));
      expect(cards.length).toBe(2);
      for (const card of cards) {
        const buttons = Array.from(card.querySelectorAll('.acts-row button'));
        expect(buttons.length).toBe(4);
        for (const b of buttons) {
          const r = b.getBoundingClientRect();
          expect(r.width).toBeGreaterThan(0);
          expect(r.right).toBeLessThanOrEqual(right);
        }
      }
    });
  }

  it('ab 900 px die Tabelle im eigenen Scrollkasten, keine Karten', async () => {
    await loaded();
    const el = fixture.nativeElement as HTMLElement;
    el.style.cssText = 'display: block; width: 1200px';
    expect(el.querySelector('.tbl-wrap.rh-scroll-hint-x')!.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(getComputedStyle(el.querySelector('.tbl-wrap')!).overflowX).toBe('auto');
    expect(getComputedStyle(el.querySelector('.up-cards')!).display).toBe('none');
  });

  // d15-rk-admin-uploads-links-erledigt-kontrast
  for (const dark of [false, true]) {
    it(`erledigte Zeile bleibt lesbar (${dark ? 'dunkel' : 'hell'})`, async () => {
      const was = setDarkTheme(dark);
      try {
        await loaded([doneBatch]);
        const el = fixture.nativeElement as HTMLElement;
        el.style.color = 'var(--mat-sys-on-surface)';
        expect(effectiveBackground(el).length).toBe(4);
        for (const sel of ['.read-mark a', '.done-mark', '.club', '.comment']) {
          const cell = el.querySelector('tr.done ' + sel)!;
          expect(textContrast(cell)).withContext(sel).toBeGreaterThanOrEqual(4.5);
          expect(getComputedStyle(cell.closest('td')!).opacity).toBe('1');
        }
      } finally { setDarkTheme(was); }
    });
  }

  for (const dark of [false, true]) {
    it(`erledigte Zeile einheitlich gedämpft, Links in Akzentfarbe (${dark ? 'dunkel' : 'hell'})`, async () => {
      const was = setDarkTheme(dark);
      try {
        await loaded([doneBatch]);
        const el = fixture.nativeElement as HTMLElement;
        const color = (e: Element) => getComputedStyle(e).color;
        const accent = document.createElement('span');
        accent.style.color = 'var(--rh-accent)';
        el.appendChild(accent);
        for (const root of ['tr.done', '.up-text.done']) {
          const who = color(el.querySelector(root + ' .who > span')!);
          for (const sel of ['.when > span', '.club', '.read-mark', '.done-mark', '.comment']) {
            expect(color(el.querySelector(`${root} ${sel}`)!)).withContext(`${root} ${sel}`).toBe(who);
          }
          expect(color(el.querySelector(root + ' .read-mark a')!)).toBe(color(accent));
        }
      } finally { setDarkTheme(was); }
    });
  }

  it('Knöpfe der Tabelle bleiben am Laptop einzeilig, die Tabelle passt', async () => {
    await useRealTranslations('de');
    await loaded([doneBatch, { ...batch, id: 4, comment: 'Runde 3, Bretter 1 bis 4 und die Nachtragspartie vom Dienstag' }]);
    const el = fixture.nativeElement as HTMLElement;
    for (const width of [1100, 1200, 1300]) {
      el.style.cssText = `display: block; width: ${width}px`;
      const labels = Array.from(el.querySelectorAll<HTMLElement>('td.acts .mdc-button__label'));
      expect(labels.map(l => l.textContent!.trim())).toContain('Wieder öffnen');
      for (const l of labels) {
        expect(l.getBoundingClientRect().height).withContext(`${width} px: ${l.textContent}`).toBeLessThan(30);
      }
      const wrap = el.querySelector('.tbl-wrap')!;
      expect(wrap.scrollWidth).withContext(`${width} px`).toBeLessThanOrEqual(wrap.clientWidth);
    }
  });

  it('„Löschen“ steht nur im ⋮-Menü und fragt nach (d15-rk-admin-uploads-loeschen-nicht-rot)', async () => {
    await loaded();
    answer = false;
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('common.delete');
    const more = el.querySelector('td.acts .more-btn') as HTMLButtonElement;
    expect(more.getAttribute('aria-label')).toBe('common.moreActions');
    more.click();
    fixture.detectChanges();
    await fixture.whenStable();
    (document.querySelector('.mat-mdc-menu-item.delete-item') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(asked).toEqual(['admin.uploads.deleteConfirm']);
    http.expectNone('/api/admin/league-uploads/3');
  });

  it('Absender und Verein als eigene Angaben, kein Text-Trennpunkt (d15-rk-admin-uploads-trennpunkt-allein)', async () => {
    await loaded([{ ...doneBatch, finishedAt: null }]);
    const row = fixture.nativeElement.querySelector('tbody tr') as HTMLElement;
    expect(Array.from(row.querySelectorAll('.who.rh-dots > span')).map(s => s.textContent)).toEqual(['kahalm', 'Testverein']);
    expect(row.querySelectorAll('.when.rh-dots > span').length).toBe(2);
    expect(row.textContent).not.toContain('·');
  });
});
