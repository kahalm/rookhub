import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError, Subject } from 'rxjs';
import { loadTranslations } from '../../../testing/real-translations';
import { AdminRolesComponent } from './admin-roles.component';
import { AdminService, Group, Role } from '../../../core/admin.service';

/** Die Gruppenliste kommt von der Admin-Seite herein (F5-020), der Tab lädt sie nicht selbst. */
/** Die Reiter markieren sich nach HTTP selbst (`inject(ChangeDetectorRef)`, Admin-Seite OnPush) — hier ein Stub. */
const cdrInjector = Injector.create({ providers: [{ provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } }] });

const GROUPS = [
  { id: 4, name: 'Everyone', isEveryone: true, memberCount: 99 }, { id: 1, name: 'Schwaz', memberCount: 10 }] as Group[];

function make(overrides: any = {}) {
  const admin = {
    getRoles: jasmine.createSpy('getRoles').and.returnValue(of([])),
    getPermissions: jasmine.createSpy('getPermissions').and.returnValue(of(['users.manage', 'books.manage'])),
    getUsers: jasmine.createSpy('getUsers').and.returnValue(of({ items: [], totalCount: 0, page: 1, pageSize: 20 })),
    createRole: jasmine.createSpy('createRole').and.returnValue(of({} as Role)),
    updateRole: jasmine.createSpy('updateRole').and.returnValue(of({} as Role)),
    deleteRole: jasmine.createSpy('deleteRole').and.returnValue(of(void 0)),
    getUserRoles: jasmine.createSpy('getUserRoles').and.returnValue(of({ userId: 1, roleIds: [2] })),
    setUserRoles: jasmine.createSpy('setUserRoles').and.returnValue(of(void 0)),
    getGroupRoles: jasmine.createSpy('getGroupRoles').and.returnValue(of({ groupId: 1, roleIds: [3] })),
    setGroupRoles: jasmine.createSpy('setGroupRoles').and.returnValue(of(void 0)),
    ...overrides,
  } as any;
  const snackbar = { info: jasmine.createSpy('info') } as any;
  const translate = { instant: (k: string) => k } as any;
  const c = runInInjectionContext(cdrInjector, () => new AdminRolesComponent(admin, snackbar, translate, {} as any));
  return { c, admin, snackbar };
}

const role = (over: Partial<Role>): Role =>
  ({ id: 1, key: 'trainer', name: 'Trainer', isSystem: false, permissions: [], memberCount: 0, ...over });

describe('AdminRolesComponent', () => {
  it('permKey maps dotted permission keys to underscore i18n keys', () => {
    expect(make().c.permKey('users.manage')).toBe('admin.roles.perm.users_manage');
  });

  it('canCreate requires a valid lowercase key and a name', () => {
    const { c } = make();
    c.newKey = 'trainer'; c.newName = 'Trainer';
    expect(c.canCreate).toBeTrue();
    c.newKey = '9bad'; // must start with a letter
    expect(c.canCreate).toBeFalse();
    c.newKey = 'trainer'; c.newName = '  ';
    expect(c.canCreate).toBeFalse();
  });

  it('createBlockedKey nennt den Grund: leer, ungültiger Schlüssel, frei (d13)', () => {
    const { c } = make();
    expect(c.createBlockedKey).toBe('admin.roles.needKeyName');
    c.newKey = 'x';                                   // ein Zeichen reicht nicht
    expect(c.createBlockedKey).toBe('admin.roles.badKey');
    c.newKey = 'trainer';
    expect(c.createBlockedKey).toBe('admin.roles.needKeyName');
    c.newName = 'Trainer';
    expect(c.createBlockedKey).toBeNull();
  });

  it('isAdminRole / assignableRoles excludes the admin role', () => {
    const { c } = make();
    c.roles = [role({ id: 1, key: 'admin', isSystem: true }), role({ id: 2, key: 'trainer' })];
    expect(c.isAdminRole(c.roles[0])).toBeTrue();
    expect(c.assignableRoles.map(r => r.id)).toEqual([2]);
  });

  it('createRole posts the lowercased key + selected permissions and reloads', () => {
    const { c, admin } = make();
    c.newKey = 'Trainer'; c.newName = 'Trainer';
    c.toggleNewPerm('books.manage');
    c.createRole();
    expect(admin.createRole).toHaveBeenCalledWith({ key: 'trainer', name: 'Trainer', permissions: ['books.manage'] });
    expect(admin.getRoles).toHaveBeenCalled();
  });

  it('selectUser loads the user role ids', () => {
    const { c, admin } = make();
    c.selectUser({ id: 1, username: 'x' } as any);
    expect(admin.getUserRoles).toHaveBeenCalledWith(1);
    expect([...c.userRoleIds]).toEqual([2]);
  });

  it('Gruppenrollen (0.589.0): ohne „Everyone", laden, umschalten, speichern, danach Rollen neu laden', () => {
    const { c, admin } = make();
    c.groups = GROUPS;
    c.ngOnInit();
    expect(c.assignableGroups.map(g => g.name)).toEqual(['Schwaz']);
    c.selectGroup(c.assignableGroups[0]);
    expect(admin.getGroupRoles).toHaveBeenCalledWith(1);
    expect([...c.groupRoleIds]).toEqual([3]);
    c.toggleGroupRole(5);
    c.toggleGroupRole(3);
    admin.getRoles.calls.reset();
    c.saveGroupRoles();
    expect(admin.setGroupRoles).toHaveBeenCalledWith(1, [5]);
    expect(admin.getRoles).toHaveBeenCalled();
  });

  it('saveUserRoles sends the toggled role ids', () => {
    const { c, admin } = make({ getUserRoles: jasmine.createSpy('getUserRoles').and.returnValue(of({ userId: 5, roleIds: [3] })) });
    c.selectUser({ id: 5, username: 'x' } as any);
    c.toggleUserRole(4);
    c.saveUserRoles();
    expect(admin.setUserRoles).toHaveBeenCalledWith(5, [3, 4]);
  });

  // W3 F5-003: der Server ERSETZT den Rollensatz — ohne geladenen Ist-Stand darf nichts gespeichert werden.
  it('Nutzerrollen: Ladefehler → Hinweis, Speichern gesperrt, kein PUT (sonst entzöge es alle übrigen Rollen)', () => {
    const { c, admin, snackbar } = make({
      getUserRoles: jasmine.createSpy('getUserRoles').and.returnValue(throwError(() => ({ status: 502 }))),
    });
    c.selectUser({ id: 7, username: 'x' } as any);
    expect(c.userRolesLoaded).toBeFalse();
    expect(snackbar.info).toHaveBeenCalledWith('admin.roles.loadError');
    c.toggleUserRole(2);
    c.saveUserRoles();
    expect(admin.setUserRoles).not.toHaveBeenCalled();
  });

  it('Nutzerrollen: späte Antwort des vorher gewählten Nutzers landet nicht beim neuen', () => {
    const a$ = new Subject<any>();
    const b$ = new Subject<any>();
    const { c, admin } = make({
      getUserRoles: jasmine.createSpy('getUserRoles').and.callFake((id: number) => id === 1 ? a$ : b$),
    });
    c.selectUser({ id: 1, username: 'a' } as any);
    c.selectUser({ id: 2, username: 'b' } as any);
    a$.next({ userId: 1, roleIds: [9] });
    expect(c.userRolesLoaded).toBeFalse();
    c.saveUserRoles();
    expect(admin.setUserRoles).not.toHaveBeenCalled();
    b$.next({ userId: 2, roleIds: [3] });
    expect([...c.userRoleIds]).toEqual([3]);
    c.saveUserRoles();
    expect(admin.setUserRoles).toHaveBeenCalledWith(2, [3]);
  });

  it('Gruppenrollen: Ladefehler → Speichern gesperrt, kein PUT', () => {
    const { c, admin, snackbar } = make({
      getGroupRoles: jasmine.createSpy('getGroupRoles').and.returnValue(throwError(() => ({ status: 500 }))),
    });
    c.selectGroup({ id: 1, name: 'Schwaz', memberCount: 10 } as any);
    expect(snackbar.info).toHaveBeenCalledWith('admin.roles.loadError');
    expect(c.groupRolesLoaded).toBeFalse();
    c.toggleGroupRole(3);
    c.saveGroupRoles();
    expect(admin.setGroupRoles).not.toHaveBeenCalled();
  });

  // F5-020: Der Tab bleibt nach dem ersten Öffnen bestehen — die Gruppenliste muss Änderungen im Gruppen-Tab folgen.
  it('Gruppenliste von der Admin-Seite: neue Gruppe zuweisbar, gelöschte gewählte Gruppe abgewählt, Rollen neu', () => {
    const { c, admin } = make();
    expect(c.groups).toEqual([]);                    // noch nie geladen
    c.groups = GROUPS;
    c.ngOnInit();
    c.selectGroup(c.assignableGroups[0]);            // Schwaz
    expect(c.groupRolesLoaded).toBeTrue();
    admin.getRoles.calls.reset();
    admin.getRoles.and.returnValue(new Subject<Role[]>());   // offen: ein loadRoles() hinge jetzt im Spinner

    c.groups = [GROUPS[0], { id: 7, name: 'Kufstein', memberCount: 0 } as Group];   // Schwaz gelöscht, Kufstein neu

    expect(c.assignableGroups.map(g => g.name)).toEqual(['Kufstein']);
    expect(c.selectedGroup).toBeNull();
    expect(c.groupRolesLoaded).toBeFalse();
    c.saveGroupRoles();
    expect(admin.setGroupRoles).not.toHaveBeenCalled();
    expect(admin.getRoles).toHaveBeenCalledTimes(1);  // die Rollenkarten nennen ihre Gruppen
    expect(c.loading).toBeFalse();                    // ohne Spinner: Entwurf/Bearbeitung bleiben sichtbar
  });

  it('Gruppenliste: gewählte Gruppe bleibt gewählt (mit frischer Mitgliederzahl), ihr Ladestand bleibt', () => {
    const { c, admin } = make();
    c.groups = GROUPS;
    c.selectGroup(GROUPS[1]);
    c.toggleGroupRole(5);
    c.groups = [GROUPS[0], { ...GROUPS[1], memberCount: 11 }];
    expect(c.selectedGroup?.memberCount).toBe(11);
    expect(c.groupRolesLoaded).toBeTrue();
    c.saveGroupRoles();
    expect(admin.setGroupRoles).toHaveBeenCalledWith(1, [3, 5]);
  });

  // W5 F5-004: ein fehlgeschlagener Such-Request beendete den Strom — danach reagierte die Suche nicht mehr.
  it('Nutzersuche ueberlebt einen fehlgeschlagenen Request', fakeAsync(() => {
    const getUsers = jasmine.createSpy('getUsers').and.returnValues(
      throwError(() => ({ status: 500 })),
      of({ items: [{ id: 5, username: 'eva' }], totalCount: 1, page: 1, pageSize: 20 }));
    const { c } = make({ getUsers });
    c.ngOnInit();
    c.onUserSearch('ev');
    tick(300);
    expect(c.searchingUsers).toBeFalse();
    c.onUserSearch('eva');
    tick(300);
    expect(getUsers).toHaveBeenCalledTimes(2);
    expect(c.userResults.map(u => u.id)).toEqual([5]);
  }));
});

describe('AdminRolesComponent – Darstellung (d14)', () => {
  const LONG = 'perm.' + 'vereinspartien hinzufügen und korrigieren '.repeat(4).trim();

  let lastFixture: ComponentFixture<AdminRolesComponent>;

  function render(width: number) {
    TestBed.configureTestingModule({
      imports: [AdminRolesComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AdminService, useValue: {
          getRoles: () => of([role({ key: 'ein-sehr-langer-rollenschluessel-fuer-das-handy', groups: ['Vorstand', 'Trainer', 'Jugend'], permissions: ['a.b', LONG] })]),
          getPermissions: () => of(['a.b', LONG]),
        } }],
    });
    const fixture = lastFixture = TestBed.createComponent(AdminRolesComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.style.display = 'block';
    el.style.width = `${width}px`;
    return el;
  }

  it('lange Rechte brechen in ihrem Abzeichen um, statt abgeschnitten zu werden', () => {
    const chips = [...render(326).querySelectorAll('.perm-chip')];
    expect(chips.length).toBe(2);
    expect(chips[1].scrollWidth).toBeLessThanOrEqual(chips[1].clientWidth);
    expect(chips[1].getBoundingClientRect().height).toBeGreaterThan(chips[0].getBoundingClientRect().height * 1.5);
  });

  it('Stift und Papierkorb stehen rechts oben neben dem Titel, nie in eigener Zeile', () => {
    const el = render(358);
    const actions = el.querySelector('.role-actions')!.getBoundingClientRect();
    const title = el.querySelector('.role-title')!.getBoundingClientRect();
    const name = el.querySelector('.role-title strong')!.getBoundingClientRect();
    expect(actions.left).toBeGreaterThanOrEqual(title.right);
    expect(actions.top).toBeLessThan(name.bottom);
    expect(actions.right).toBeLessThanOrEqual(el.querySelector('.role-card')!.getBoundingClientRect().right);
  });

  it('Kästchen einer Rasterzeile stehen auf gleicher Höhe, mittig zur ersten Textzeile', () => {
    const el = render(700);
    const boxes = [...el.querySelectorAll('.create-role .perm-grid mat-checkbox')];
    const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
    const [a, b] = boxes.map(x => x.querySelector('.mdc-checkbox')!.getBoundingClientRect());
    expect(b.top).toBeCloseTo(a.top, 0);
    const label = boxes[0].querySelector('.mdc-label')!.getBoundingClientRect();   // einzeilig
    expect(Math.abs(mid(label) - mid(a))).toBeLessThan(2);
    expect(boxes[1].querySelector('.mdc-label')!.getBoundingClientRect().height).toBeGreaterThan(label.height);
  });

  it('d15: beim Bearbeiten steht „Rechte“ über den Häkchen und benennt die Gruppe', () => {
    const el = render(700);
    el.querySelector<HTMLButtonElement>('.role-actions button')!.click();
    lastFixture.detectChanges();
    const grid = el.querySelector('.role-card .perm-grid')!;
    const title = grid.previousElementSibling!;
    expect(title.tagName).toBe('H4');
    expect(title.textContent).toBe('admin.roles.permsTitle');
    expect(grid.getAttribute('role')).toBe('group');
    expect(grid.getAttribute('aria-labelledby')).toBe(title.id);
    const field = el.querySelector('.role-name-field')!.getBoundingClientRect();
    expect(title.getBoundingClientRect().top - field.bottom).toBeCloseTo(12, 0);
    // d16: das schwebende Label braucht Luft zum Titel darüber
    expect(field.top - el.querySelector('.role-title')!.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(19.5);
  });

  it('d15: beide Einleitungen sind ein Satz mit ? dahinter', async () => {
    const el = render(358);
    const intro = el.querySelector('h2 + .intro')!;
    expect(intro.querySelector('app-help-hint')).not.toBeNull();
    expect(getComputedStyle(intro).fontSize).withContext('Einleitung in Fließtextgröße (d16)').toBe(getComputedStyle(intro.parentElement!).fontSize);
    expect(el.querySelector('.group-roles .hint app-help-hint')).not.toBeNull();
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      const roles = (await loadTranslations(lang) as any).admin.roles;
      for (const key of ['intro', 'groupHint']) {
        expect(roles[key].match(/[.!?](?=\s|$)/g)?.length).withContext(`${lang} ${key}`).toBe(1);
        expect(roles[key + 'Help']).withContext(`${lang} ${key}`).toBeTruthy();
      }
    }
  });
});
