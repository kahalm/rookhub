import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { SnackbarService } from '../../core/snackbar.service';
import { SharedLinksCardComponent } from './shared-links-card.component';

// Codereview A2-006 (entschieden 25.10.2026): eigene /l/-Links auflisten und widerrufen.
describe('SharedLinksCardComponent', () => {
  let http: HttpTestingController;
  let confirmAnswer = true;
  let snack: jasmine.SpyObj<SnackbarService>;
  const lines = [
    { id: 1, shareToken: 'tokA', title: 'Najdorf', repertoireName: 'Sizilianisch', repertoireId: 3, createdAt: '2026-10-20T10:00:00Z' },
    { id: 2, shareToken: 'tokB', title: null, repertoireName: null, repertoireId: null, createdAt: '2026-10-21T10:00:00Z' },
  ];

  beforeEach(() => {
    confirmAnswer = true;
    snack = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['success', 'warn']);
    TestBed.configureTestingModule({
      imports: [SharedLinksCardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ConfirmService, useValue: { ask: () => of(confirmAnswer) } },
        { provide: SnackbarService, useValue: snack },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function render() {
    const fixture = TestBed.createComponent(SharedLinksCardComponent);
    fixture.detectChanges();
    http.expectOne({ url: '/api/repertoires/shared-lines', method: 'GET' }).flush(lines);
    fixture.detectChanges();
    return fixture;
  }

  it('listet die eigenen Linien-Links mit Öffnen-Link; ohne Titel steht der Ersatz', () => {
    const el: HTMLElement = render().nativeElement;
    const rows = el.querySelectorAll('li.row');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('.title')?.textContent?.trim()).toBe('Najdorf');
    expect(rows[0].querySelector('a.open')?.getAttribute('href')).toBe('/l/tokA');
    expect(rows[1].querySelector('.title')?.textContent?.trim()).toBe('—');
  });

  it('markiert abgelaufene Links, zeigt bei gültigen das Ablaufdatum', () => {
    lines.push({ id: 3, shareToken: 'tokC', title: 'Alt', repertoireName: 'R', repertoireId: 3, createdAt: '2026-01-01T10:00:00Z', expiresAt: '2026-01-31T10:00:00Z' } as any);
    lines.push({ id: 4, shareToken: 'tokD', title: 'Neu', repertoireName: 'R', repertoireId: 3, createdAt: '2026-11-01T10:00:00Z', expiresAt: '2999-01-01T10:00:00Z' } as any);
    try {
      const rows = (render().nativeElement as HTMLElement).querySelectorAll('li.row');
      expect(rows[2].querySelector('.meta .expired')).not.toBeNull();
      expect(rows[3].querySelector('.meta .expired')).toBeNull();
      expect(rows[3].querySelector('.meta')?.textContent).toContain('profile.sharedLinks.validUntil');
      expect(rows[0].querySelector('.meta')?.textContent).not.toContain('validUntil');
    } finally {
      lines.splice(2);
    }
  });

  it('widerruft nach Rückfrage und nimmt die Zeile heraus; Abbruch tut nichts', () => {
    const fixture = render();
    const el: HTMLElement = fixture.nativeElement;

    confirmAnswer = false;
    (el.querySelector('li.row button.revoke') as HTMLButtonElement).click();
    http.expectNone('/api/repertoires/shared-lines/1');

    confirmAnswer = true;
    (el.querySelector('li.row button.revoke') as HTMLButtonElement).click();
    http.expectOne({ url: '/api/repertoires/shared-lines/1', method: 'DELETE' }).flush(null);
    fixture.detectChanges();
    expect(el.querySelectorAll('li.row').length).toBe(1);
    expect(snack.success).toHaveBeenCalledWith('profile.sharedLinks.revoked');
  });

  it('leere Liste und Ladefehler zeigen einen Hinweis', () => {
    const fixture = TestBed.createComponent(SharedLinksCardComponent);
    fixture.detectChanges();
    http.expectOne('/api/repertoires/shared-lines').flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.empty')).not.toBeNull();

    const failing = TestBed.createComponent(SharedLinksCardComponent);
    failing.detectChanges();
    http.expectOne('/api/repertoires/shared-lines').flush('x', { status: 500, statusText: 'err' });
    failing.detectChanges();
    expect(failing.nativeElement.querySelector('.error')).not.toBeNull();
  });

  it('d14-rk-profil-teilen-link-knoepfe-getrennt: beide Knöpfe in einer Zeile, schmal „Widerrufen“ nur als Symbol', () => {
    const el: HTMLElement = render().nativeElement;
    el.style.display = 'block';
    el.style.width = '338px';
    const row = el.querySelector('li.row')!;
    const open = row.querySelector('.actions > a.open')!.getBoundingClientRect();
    const revoke = row.querySelector('.actions > button.revoke')!;
    const box = revoke.getBoundingClientRect();
    expect(Math.abs((open.top + open.bottom) / 2 - (box.top + box.bottom) / 2)).toBeLessThan(2);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5);
    expect(getComputedStyle(revoke.querySelector('.lbl')!).display).toBe('none');
    expect(revoke.getAttribute('aria-label')).toBe('profile.sharedLinks.revoke');
    el.style.width = '568px';
    expect(getComputedStyle(revoke.querySelector('.lbl')!).display).not.toBe('none');
  });

  it('d14-Nachsicht: Umbruch der Angaben beginnt keine Zeile mit einem Trennpunkt, Daten bleiben ganz', () => {
    const el: HTMLElement = render().nativeElement;
    const meta = el.querySelector('li.row .meta')!;
    expect(meta.classList).toContain('rh-dots');
    expect(meta.textContent).not.toContain('·');
    expect(meta.children.length).toBe(2);
    expect(getComputedStyle(meta.querySelector('.when')!).whiteSpace).toBe('nowrap');
  });

  it('d6-rk-profil-teilen-links-textstapel: Erklärung hinter dem ?, kein Hinweis-Absatz und keine Pfadkürzel', () => {
    const el: HTMLElement = render().nativeElement;
    expect(el.querySelector('h4 app-help-hint')).not.toBeNull();
    expect(el.querySelectorAll('p.hint').length).withContext('mit Liste kein Hinweis-Absatz').toBe(0);
    expect(el.textContent).not.toContain('/l/…');
    expect(el.textContent).not.toContain('/g/…');
  });
});
