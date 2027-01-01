import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { AdminService } from '../../../core/admin.service';
import { AuthService } from '../../../core/auth.service';
import { MenuService } from '../../../core/menu.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../../testing/contrast';
import { ResetLinkDialogComponent } from '../reset-link-dialog.component';
import { LockUserDialogComponent } from '../lock-user-dialog.component';
import { AdminUsersTabComponent } from './admin-users-tab.component';

/** Rückfrage-Doppelgänger: `answer` legt fest, was der Dialog liefert (F5-013). */
const confirmStub = { answer: true, ask: jasmine.createSpy('ask') };
/** MatDialog-Doppelgänger für den Reset-Link-Dialog (UX-002). */
const dialogStub = { open: jasmine.createSpy('open') };

/** Ohne Template/ngOnInit — testet die Komponenten-Logik (aus admin.component.spec umgezogen, Zerlegung Z30). */
function make(adminOverrides: any = {}, auth: any = {}) {
  const adminService = {
    getUsers: jasmine.createSpy('getUsers').and.returnValue(of({ items: [], totalCount: 0 })),
    ...adminOverrides,
  };
  const snackbar = { info: jasmine.createSpy('info') };
  const router = { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) };
  const menu = { refresh: jasmine.createSpy('refresh') };
  // Standard: Admin; Tests überschreiben einzelne Felder.
  const authStub = { has: () => true, isAdminLive: true, ...auth };
  TestBed.configureTestingModule({
    providers: [
      { provide: AdminService, useValue: adminService },
      { provide: AuthService, useValue: authStub },
      { provide: MenuService, useValue: menu },
      { provide: Router, useValue: router },
      { provide: SnackbarService, useValue: snackbar },
      { provide: TranslateService, useValue: { instant: (k: string) => k } },
      { provide: ConfirmService, useValue: confirmStub },
      { provide: MatDialog, useValue: dialogStub },
      { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
    ],
  });
  const c = TestBed.runInInjectionContext(() => new AdminUsersTabComponent());
  return { c, adminService, snackbar, router, menu };
}

describe('AdminUsersTabComponent', () => {
  beforeEach(() => {
    confirmStub.answer = true;
    confirmStub.ask = jasmine.createSpy('ask').and.callFake(() => of(confirmStub.answer));
    dialogStub.open = jasmine.createSpy('open');
  });

  it('lädt beim Öffnen die erste Seite der Konten', () => {
    const getUsers = jasmine.createSpy('getUsers').and.returnValue(of({ items: [{ id: 1, username: 'a' }], totalCount: 41 }));
    const { c } = make({ getUsers });
    c.ngOnInit();
    expect(getUsers).toHaveBeenCalledWith('', 1, 20);
    expect(c.users().length).toBe(1);
    expect(c.usersTotalCount()).toBe(41);
    expect(c.usersLoading()).toBeFalse();
  });

  it('Blättern lädt mit Seite und Größe der Leiste neu', () => {
    const getUsers = jasmine.createSpy('getUsers').and.returnValue(of({ items: [], totalCount: 0 }));
    const { c } = make({ getUsers });
    c.userSearch.set('bob');
    c.onUsersPageChange({ pageIndex: 2, pageSize: 50, length: 0 } as any);
    expect(getUsers).toHaveBeenCalledWith('bob', 3, 50);
  });

  it('ein Ladefehler meldet sich und beendet das Laden', () => {
    const { c, snackbar } = make({ getUsers: jasmine.createSpy('getUsers').and.returnValue(throwError(() => ({ status: 500 }))) });
    c.loadUsers();
    expect(snackbar.info).toHaveBeenCalledWith('admin.users.errors.load');
    expect(c.usersLoading()).toBeFalse();
  });

  // UX-002 / P-2: Konten ohne E-Mail bekommen vom Admin einen einmaligen Reset-Link.
  it('createResetLink ruft den Dienst und zeigt den Link im Dialog (mit E-Mail-Hinweis)', () => {
    const res = { link: 'https://rookhub.example/reset-password?token=abc', expiresAt: '2026-10-25T08:00:00Z' };
    const createPasswordResetLink = jasmine.createSpy('createPasswordResetLink').and.returnValue(of(res));
    const { c, snackbar } = make({ createPasswordResetLink });

    c.createResetLink({ id: 7, username: 'spieler', email: '' } as any);

    expect(createPasswordResetLink).toHaveBeenCalledWith(7);
    expect(dialogStub.open).toHaveBeenCalledTimes(1);
    const [cmp, cfg] = dialogStub.open.calls.mostRecent().args;
    expect(cmp).toBe(ResetLinkDialogComponent);
    expect(cfg.data).toEqual({ username: 'spieler', link: res.link, expiresAt: res.expiresAt, hasEmail: false });
    expect(c.resetLinkBusyId()).toBeNull();
    expect(snackbar.info).not.toHaveBeenCalled();
  });

  it('createResetLink meldet einen Fehler per Snackbar und öffnet keinen Dialog', () => {
    const createPasswordResetLink = jasmine.createSpy('createPasswordResetLink')
      .and.returnValue(throwError(() => ({ status: 403, error: {} })));
    const { c, snackbar } = make({ createPasswordResetLink });

    c.createResetLink({ id: 3, username: 'boss', email: 'b@x' } as any);

    expect(dialogStub.open).not.toHaveBeenCalled();
    expect(snackbar.info).toHaveBeenCalledWith('admin.users.resetLink.error');
    expect(c.resetLinkBusyId()).toBeNull();
  });

  it('createResetLink sperrt Doppelklicks, solange ein Link entsteht', () => {
    const pending = new Subject<any>();
    const createPasswordResetLink = jasmine.createSpy('createPasswordResetLink').and.returnValue(pending);
    const { c } = make({ createPasswordResetLink });

    c.createResetLink({ id: 7, username: 'a' } as any);
    c.createResetLink({ id: 7, username: 'a' } as any);

    expect(createPasswordResetLink).toHaveBeenCalledTimes(1);
    expect(c.resetLinkBusyId()).toBe(7);
  });

  // F1-013: AuthService.impersonate liefert false, wenn die Admin-Sicherung nicht geschrieben werden kann
  // (Speicher gesperrt/voll) — dann kein „Eingestiegen als …", kein Menü-Auffrischen, kein Sprung ins Dashboard.
  it('impersonate meldet den Fehlschlag und bleibt, wenn die Admin-Sicherung nicht geschrieben werden kann', () => {
    const auth = { impersonate: jasmine.createSpy('impersonate').and.returnValue(false) };
    const token = { token: 't', userId: 7, username: 'spieler', isAdmin: false };
    const { c, snackbar, router, menu } = make({ impersonate: jasmine.createSpy('impersonate').and.returnValue(of(token)) }, auth);

    c.impersonate({ id: 7, username: 'spieler' } as any);

    expect(auth.impersonate).toHaveBeenCalledWith(token as any);
    expect(snackbar.info).toHaveBeenCalledWith('admin.users.impersonateFailed');
    expect(snackbar.info).not.toHaveBeenCalledWith('admin.users.impersonateStarted');
    expect(menu.refresh).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(c.impersonatingId()).toBeNull();
  });

  it('impersonate steigt ein, frischt das Menü auf und geht ins Dashboard', () => {
    const auth = { impersonate: jasmine.createSpy('impersonate').and.returnValue(true) };
    const token = { token: 't', userId: 7, username: 'spieler', isAdmin: false };
    const { c, snackbar, router, menu } = make({ impersonate: jasmine.createSpy('impersonate').and.returnValue(of(token)) }, auth);

    c.impersonate({ id: 7, username: 'spieler' } as any);

    expect(menu.refresh).toHaveBeenCalled();
    expect(snackbar.info).toHaveBeenCalledWith('admin.users.impersonateStarted');
    expect(snackbar.info).not.toHaveBeenCalledWith('admin.users.impersonateFailed');
    expect(router.navigate).toHaveBeenCalledWith(['/dashboard']);
  });

  it('users.manage ohne Admin-Flag: kein Admin-Umschalter, Admin-Konten ohne Aktionen', () => {
    const { c } = make({}, { isAdminLive: false });
    expect(c.actorIsAdmin).toBeFalse();
    expect(c.canManageUser({ id: 5, isAdmin: false } as any)).toBeTrue();
    expect(c.canManageUser({ id: 6, isAdmin: true } as any)).toBeFalse();
  });

  // F5-013: Admin-Recht nur nach Rückfrage, als Soll-Wert, Knopf während der Anfrage gesperrt.
  // Codereview P-4 (Entscheidung 2026-10-25): Sperren/Entsperren in der Nutzerliste über POST/DELETE …/lock.
  describe('Sperren', () => {
    const until = '2026-11-03T23:00:00.000Z';

    it('„Sperren …“ öffnet den Dialog und sperrt mit Ende und Grund; die Zeile zeigt den Status', () => {
      const lockUser = jasmine.createSpy('lockUser').and.returnValue(of({ id: 5, username: 'spam', lockedUntil: until }));
      const { c, snackbar } = make({ lockUser }, { currentUser: { userId: 1 } });
      dialogStub.open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of({ until, reason: 'Spam' }) });
      const u: any = { id: 5, username: 'spam', isAdmin: false };
      c.users.set([u]);

      c.lockUser(u);

      expect(dialogStub.open.calls.mostRecent().args[0]).toBe(LockUserDialogComponent);
      expect(lockUser).toHaveBeenCalledWith(5, until, 'Spam');
      expect(u.lockedUntil).toBe(until);
      expect(c.isLocked(u)).toBeTrue();
      expect(c.lockBusyId()).toBeNull();
      expect(snackbar.info).toHaveBeenCalledWith('admin.users.lock.locked');
    });

    it('Abbrechen im Dialog sperrt nicht', () => {
      const lockUser = jasmine.createSpy('lockUser');
      const { c } = make({ lockUser }, { currentUser: { userId: 1 } });
      dialogStub.open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) });
      c.lockUser({ id: 5, username: 'x', isAdmin: false } as any);
      expect(lockUser).not.toHaveBeenCalled();
    });

    it('„Entsperren“ hebt die Sperre auf', () => {
      const unlockUser = jasmine.createSpy('unlockUser').and.returnValue(of({ id: 5, username: 'spam', lockedUntil: null }));
      const { c, snackbar } = make({ unlockUser }, { currentUser: { userId: 1 } });
      const u: any = { id: 5, username: 'spam', isAdmin: false, lockedUntil: until };
      c.unlockUser(u);
      expect(unlockUser).toHaveBeenCalledWith(5);
      expect(u.lockedUntil).toBeNull();
      expect(snackbar.info).toHaveBeenCalledWith('admin.users.lock.unlocked');
    });

    it('ein Fehler beim Entsperren meldet sich und gibt den Knopf frei', () => {
      const failing = make({ unlockUser: () => throwError(() => ({ status: 500 })) }, { currentUser: { userId: 1 } });
      failing.c.unlockUser({ id: 6, username: 'b', isAdmin: false, lockedUntil: until } as any);
      expect(failing.snackbar.info).toHaveBeenCalledWith('admin.users.lock.unlockFailed');
      expect(failing.c.lockBusyId()).toBeNull();
    });

    it('das eigene Konto und — für Nicht-Admins — Admin-Konten sind nicht sperrbar', () => {
      const { c } = make({}, { currentUser: { userId: 1 }, isAdminLive: false });
      expect(c.canLock({ id: 1, isAdmin: false } as any)).toBeFalse();
      expect(c.canLock({ id: 2, isAdmin: true } as any)).toBeFalse();
      expect(c.canLock({ id: 3, isAdmin: false } as any)).toBeTrue();
    });

    it('unbefristet = Jahr 9999', () => {
      const { c } = make();
      expect(c.isIndefinite({ lockedUntil: '9999-12-31T00:00:00Z' } as any)).toBeTrue();
      expect(c.isIndefinite({ lockedUntil: until } as any)).toBeFalse();
    });
  });

  describe('Admin-Recht', () => {
    it('fragt mit dem Namen nach und setzt dann den Soll-Wert', () => {
      const setAdmin = jasmine.createSpy('setAdmin').and.returnValue(of({ id: 4, isAdmin: true }));
      const { c } = make({ setAdmin });
      const user = { id: 4, username: 'bob', isAdmin: false } as any;

      c.toggleAdmin(user);

      expect(confirmStub.ask).toHaveBeenCalledWith('admin.users.confirmPromote', { username: 'bob' }, { confirm: 'admin.users.promote' });
      expect(setAdmin).toHaveBeenCalledWith(4, true);
      expect(user.isAdmin).toBeTrue();
      expect(c.adminBusyId()).toBeNull();
    });

    it('Abbrechen ändert nichts', () => {
      confirmStub.answer = false;
      const setAdmin = jasmine.createSpy('setAdmin');
      const { c } = make({ setAdmin });

      c.toggleAdmin({ id: 4, username: 'bob', isAdmin: true } as any);

      expect(confirmStub.ask).toHaveBeenCalledWith('admin.users.confirmDemote', { username: 'bob' }, { confirm: 'admin.users.demote' });
      expect(setAdmin).not.toHaveBeenCalled();
    });

    it('ein zweiter Klick während der Anfrage schickt keine zweite', () => {
      const pending = new Subject<any>();
      const setAdmin = jasmine.createSpy('setAdmin').and.returnValue(pending);
      const { c } = make({ setAdmin });
      const user = { id: 4, username: 'bob', isAdmin: false } as any;

      c.toggleAdmin(user);
      expect(c.adminBusyId()).toBe(4);
      c.toggleAdmin(user);
      expect(setAdmin).toHaveBeenCalledTimes(1);

      pending.next({ id: 4, isAdmin: true });
      expect(c.adminBusyId()).toBeNull();
    });
  });

  it('Löschen fragt mit dem Namen nach und lädt danach neu', () => {
    const deleteUser = jasmine.createSpy('deleteUser').and.returnValue(of(null));
    const { c, adminService } = make({ deleteUser });
    c.deleteUser({ id: 9, username: 'weg' } as any);
    expect(confirmStub.ask).toHaveBeenCalledWith('admin.users.deleteConfirm', { username: 'weg' });
    expect(deleteUser).toHaveBeenCalledWith(9);
    expect(adminService.getUsers).toHaveBeenCalled();
  });
});

/** Gerendert (OnPush): die Darstellung folgt den Signalen, auch nach einer Antwort ohne Klick. */
describe('AdminUsersTabComponent – Darstellung', () => {
  async function render(users: any[], auth: any = {}) {
    TestBed.configureTestingModule({
      imports: [AdminUsersTabComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AdminService, useValue: { getUsers: () => of({ items: users, totalCount: users.length }) } },
        { provide: MenuService, useValue: { refresh: () => {} } },
        { provide: AuthService, useValue: { currentUser: { userId: 1, isAdmin: true }, has: () => true, isAdminLive: true, ...auth } },
      ],
    });
    const fixture = TestBed.createComponent(AdminUsersTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('creates (template AOT-compiles + DI resolves)', async () => {
    const fixture = await render([]);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('rendert Tabellenzeilen und Karten je Konto', async () => {
    const fixture = await render([
      { id: 3, username: 'kahalm', email: 'k@example.com', isAdmin: true, groups: ['Schwaz'], createdAt: '2026-01-01T00:00:00Z' },
      { id: 4, username: 'test', email: null, isAdmin: false, groups: [], createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('tr.mat-mdc-row').length).toBe(2);
    expect(el.querySelectorAll('.user-card').length).toBe(2);
    expect(el.querySelector('mat-paginator')).not.toBeNull();
  });

  it('gesperrte Konten zeigen den Status und „Entsperren“, andere „Sperren …“, das eigene keins (P-4)', async () => {
    const fixture = await render([
      { id: 1, username: 'ich', isAdmin: true, groups: [], createdAt: '2026-01-01T00:00:00Z' },
      { id: 5, username: 'spam', isAdmin: false, groups: [], createdAt: '2026-01-01T00:00:00Z', lockedUntil: '9999-12-31T00:00:00Z' },
      { id: 6, username: 'nett', isAdmin: false, groups: [], createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tr.mat-mdc-row'));
    expect(rows[0].querySelector('.lock-btn, .unlock-btn')).toBeNull();
    expect(rows[1].querySelector('.lock-status')!.textContent).toContain('admin.users.lock.statusIndefinite');
    expect(rows[1].querySelector('.unlock-btn')).not.toBeNull();
    expect(rows[2].querySelector('.lock-btn')).not.toBeNull();
    expect(rows[2].querySelector('.lock-status')).toBeNull();
  });

  // d14: Löschen und Einsteigen lehnt der Server beim eigenen Konto immer ab; der Papierkorb rückte an den Platz von „Sperren“.
  it('eigene Zeile ohne Einsteigen, Sperren, Löschen; der Schlüssel bleibt in seiner Spalte (Tabelle und Karte)', async () => {
    const fixture = await render([
      { id: 1, username: 'ich', isAdmin: true, groups: [], createdAt: '2026-01-01T00:00:00Z' },
      { id: 6, username: 'nett', isAdmin: false, groups: [], createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const el = fixture.nativeElement as HTMLElement;
    const icons = (root: Element) => Array.from(root.querySelectorAll('button mat-icon')).map(i => i.textContent!.trim());
    const cells = Array.from(el.querySelectorAll('tr.mat-mdc-row td.mat-column-actions'));
    expect(icons(cells[0])).toEqual(['key', 'remove_moderator']);
    expect(icons(cells[1])).toEqual(['login', 'key', 'add_moderator', 'block', 'delete']);
    const keyX = cells.map(c => Array.from(c.querySelectorAll('button')).find(b => b.textContent!.includes('key'))!.getBoundingClientRect().left);
    expect(keyX[0]).toBeGreaterThan(0);
    expect(Math.abs(keyX[0] - keyX[1])).toBeLessThanOrEqual(1);
    const cards = Array.from(el.querySelectorAll('.user-card .uc-actions'));
    expect(icons(cards[0])).toEqual(['more_vert']);
    expect(icons(cards[1])).toEqual(['login', 'more_vert']);
    (cards[0].querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(document.querySelector('.mat-mdc-menu-panel')).not.toBeNull();
    expect(document.querySelector('.mat-mdc-menu-panel .delete-item')).toBeNull();
  });

  // UI-Sweep z2 (z2-rk-admin-suche-abstand): das Nutzer-Suchfeld reserviert keinen leeren Hilfstext-Platz.
  it('das Nutzer-Suchfeld reserviert keinen Platz für Hilfstext', async () => {
    const fixture = await render([]);
    const field = (fixture.nativeElement as HTMLElement).querySelector('mat-form-field.search-field') as HTMLElement;
    expect(field).not.toBeNull();
    expect(field.querySelector('.mat-mdc-form-field-subscript-dynamic-size')).not.toBeNull();
  });
});

describe('AdminUsersTabComponent – Stile', () => {
  const css = () => (((AdminUsersTabComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
    .join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');

  it('zeigt die Kartenfassung bis 899.98 px und laesst Datum/Aktionen der Tabelle nie umbrechen (a1-rk-admin-nutzer-schmal)', () => {
    expect(css()).toMatch(/@media \(max-width: ?899\.98px\) ?\{[^@]*\.users-table-wrap[^{]*\{ ?display: ?none/);
    expect(css()).not.toContain('599.98px');
    expect(css()).toMatch(/\.users-table td\.mat-column-actions[^{]*\{ ?white-space: ?nowrap/);
  });

  it('Suchfeld mit 4 px Nachabstand (Falz-Runde 16.10.)', () => {
    expect(css()).toMatch(/\.search-field ?\{[^}]*margin-bottom: ?4px/);
  });

  it('Kartenliste klebt nicht an der Blätterleiste (b1-rk-admin-handy-seitenwahl-klebt)', () => {
    expect(css()).toMatch(/@media \(max-width: ?899\.98px\) ?\{[^@]*\.user-cards ?\{[^}]*margin-bottom: ?12px/);
  });
});

describe('AdminUsersTabComponent – Admin-Schild (d15)', () => {
  it('sitzt in der Mitte seiner Tabellenzelle', async () => {
    TestBed.configureTestingModule({
      imports: [AdminUsersTabComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AdminService, useValue: { getUsers: () => of({ items: [
          { id: 1, username: 'chefin', email: 'chefin@example.test', isAdmin: true, groups: [], createdAt: '2026-01-01T00:00:00Z' },
        ], totalCount: 1 }) } },
        { provide: AuthService, useValue: { currentUser: { userId: 9 }, has: () => true, isAdminLive: true } },
        { provide: MenuService, useValue: { refresh: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(AdminUsersTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const badge = (fixture.nativeElement as HTMLElement).querySelector('td .admin-badge')!;
    const mid = (e: Element) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    expect(badge.getBoundingClientRect().height).toBe(20);
    expect(Math.abs(mid(badge) - mid(badge.closest('td')!))).toBeLessThanOrEqual(1);
    expect(badge.getAttribute('role')).toBe('img');
    expect(badge.getAttribute('aria-hidden')).toBe('false');
    expect(badge.getAttribute('aria-label')).toBe('admin.users.columns.admin');
  });

  it('hebt sich hell und dunkel mindestens 3:1 ab (d16)', () => {
    const cleanup = mountWithComponentStyles(AdminUsersTabComponent, '<i class="admin-badge">x</i>', 'var(--mat-sys-surface)');
    const was = setDarkTheme(false);
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        expect(textContrast(document.querySelector('.admin-badge')!)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(3);
      }
    } finally { setDarkTheme(was); cleanup(); }
  });
});
