import { ChangeDetectionStrategy, Component, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { renderAfterHttpInterceptor } from '../../../core/render-after-http.interceptor';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { AdminMenuVisibilityComponent } from './admin-menu-visibility.component';
import { AdminMessagesComponent } from './admin-messages.component';
import { AdminRolesComponent } from './admin-roles.component';
import { AdminDailyPuzzleComponent } from './admin-daily-puzzle.component';
import { AdminChessableDownloadComponent } from './admin-chessable-download.component';

/*
 * UI-Sweep 10.11.2026: `/admin?tab=menu|messages|roles` blieben per Direktlink dauerhaft am Ladekreis. Die Admin-Seite
 * ist OnPush, und Angular 22 zeichnet nach einer HTTP-Antwort nicht von selbst neu — die Reiter (CheckAlways, Felder im
 * subscribe gesetzt) wurden nie mehr geprüft. Die Hosts hier sind OnPush wie die Admin-Seite; gezeichnet wird nur über
 * autoDetectChanges + whenStable (also über den Scheduler wie im Browser), kein manuelles detectChanges nach der Antwort.
 */
@Component({ selector: 'app-h-menu', standalone: true, imports: [AdminMenuVisibilityComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-menu-visibility [groups]="[]" />' })
class MenuHost {}
@Component({ selector: 'app-h-msg', standalone: true, imports: [AdminMessagesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-messages />' })
class MessagesHost {}
@Component({ selector: 'app-h-roles', standalone: true, imports: [AdminRolesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-roles [groups]="[]" />' })
class RolesHost {}
@Component({ selector: 'app-h-daily', standalone: true, imports: [AdminDailyPuzzleComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-daily-puzzle />' })
class DailyHost {}
@Component({ selector: 'app-h-dl', standalone: true, imports: [AdminChessableDownloadComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-chessable-download />' })
class ChessableHost {}

describe('Admin-Reiter unter der OnPush-Admin-Seite (Direktlink, UI-Sweep 10.11.2026)', () => {
  let http: HttpTestingController;

  async function open<T>(host: Type<T>): Promise<ComponentFixture<T>> {
    await TestBed.configureTestingModule({
      imports: [host],
      providers: [
        // wie im Browser: renderAfterHttp tickt nach jeder Antwort — der Lauf steigt aber nicht in die nicht markierte
        // OnPush-Elternansicht hinab, deshalb braucht der Reiter selbst ein markForCheck.
        provideHttpClient(withInterceptors([renderAfterHttpInterceptor])), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(host);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  const spinner = (f: ComponentFixture<unknown>) => (f.nativeElement as HTMLElement).querySelector('app-loading-spinner');
  const text = (f: ComponentFixture<unknown>) => (f.nativeElement as HTMLElement).textContent ?? '';

  afterEach(() => http.verify());

  it('Menü: Ladekreis verschwindet nach der Antwort', async () => {
    const f = await open(MenuHost);
    expect(spinner(f)).withContext('vor der Antwort').not.toBeNull();
    http.expectOne('/api/admin/menu').flush([{ key: 'courses', level: 'All', groupIds: [] }]);
    http.match('/api/menu').forEach(r => r.flush([]));   // MenuService (eigene Navbar) lädt selbst
    await f.whenStable();
    expect(spinner(f)).toBeNull();
  });

  it('Nachrichten: Ladekreis verschwindet nach der Antwort', async () => {
    const f = await open(MessagesHost);
    expect(spinner(f)).withContext('vor der Antwort').not.toBeNull();
    http.expectOne('/api/admin/messages/threads').flush([]);
    await f.whenStable();
    expect(spinner(f)).toBeNull();
  });

  it('Rollen: Ladekreis verschwindet, Rollen erscheinen', async () => {
    const f = await open(RolesHost);
    expect(spinner(f)).withContext('vor der Antwort').not.toBeNull();
    http.expectOne('/api/admin/roles/permissions').flush([]);
    http.expectOne('/api/admin/roles').flush([
      { id: 7, key: 'mein-testrolle', name: 'Meine Testrolle', permissions: [], isSystem: false, memberCount: 0, groups: [] },
    ]);
    await f.whenStable();
    expect(spinner(f)).toBeNull();
    expect(text(f)).toContain('Meine Testrolle');
    // d13: gesperrtes „Rolle anlegen“ nennt den Grund, die Rechte haben eine Überschrift
    const create = (f.nativeElement as HTMLElement).querySelector('.create-role')!;
    expect(create.querySelector('.why')!.textContent).toContain('admin.roles.needKeyName');
    expect(create.querySelector('.perm-grid')!.getAttribute('aria-labelledby')).toBe(create.querySelector('h4')!.id);
  });

  it('Tagespuzzle: Ladekreis verschwindet auch bei 404 (kein Puzzle für den Tag)', async () => {
    const f = await open(DailyHost);
    expect(spinner(f)).withContext('vor der Antwort').not.toBeNull();
    http.expectOne(r => r.url.startsWith('/api/book-puzzles/daily/')).flush(null, { status: 404, statusText: 'Not Found' });
    await f.whenStable();
    expect(spinner(f)).toBeNull();
  });

  it('Tagespuzzle: Buchtitel statt Dateiname, keine LineId-Zeile (d13)', async () => {
    const f = await open(DailyHost);
    http.expectOne(r => r.url.startsWith('/api/book-puzzles/daily/')).flush({
      id: 42, lineId: '1001_Exercises_firstkey.pgn#7', bookFileName: '1001_Exercises_firstkey.pgn', bookTitle: '1001 Chess Exercises',
      title: null, difficulty: null, bookRating: null,
    });
    await f.whenStable();
    const card = (f.nativeElement as HTMLElement).querySelector('.daily-card')!;
    expect(card.textContent).toContain('1001 Chess Exercises');
    expect(card.textContent).not.toContain('.pgn');
    expect(card.textContent).not.toContain('LineId');
    expect(card.querySelector('[title="1001_Exercises_firstkey.pgn#7"]')!.textContent).toBe('#42');
  });

  it('Kurse holen: Leerzustand erscheint nach der Antwort', async () => {
    const f = await open(ChessableHost);
    expect(text(f)).not.toContain('admin.courseDl.noUsers');
    http.expectOne('/api/chessable/admin/credentialed-users').flush([]);
    await f.whenStable();
    expect(text(f)).toContain('admin.courseDl.noUsers');
    expect((f.nativeElement as HTMLElement).querySelector('p.hint app-help-hint')).not.toBeNull();   // ein Satz, Rest hinter dem ?
    // d14: ohne reservierten Hinweisplatz sitzen Feldrahmen und Häkchen auf gleicher Höhe
    const root = f.nativeElement as HTMLElement;
    const mid = (sel: string) => { const r = root.querySelector(sel)!.getBoundingClientRect(); return r.top + r.height / 2; };
    expect(Math.abs(mid('.dl-user .mat-mdc-text-field-wrapper') - mid('.dl-controls .mdc-checkbox'))).toBeLessThanOrEqual(1);
  });
});
