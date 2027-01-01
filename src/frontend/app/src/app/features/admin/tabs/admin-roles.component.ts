import { Component, Input, OnInit, ChangeDetectionStrategy, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, switchMap } from 'rxjs/operators';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { AdminService, AdminUser, GroupOption, Role } from '../../../core/admin.service';
import { apiErrorText } from '../../../core/api-error';

/**
 * Admin-Tab „Rollen & Berechtigungen" (RBAC Phase 4): Rollen anlegen/bearbeiten/löschen inkl.
 * Permission-Auswahl (Checkboxen aus den Code-Konstanten) + Rollen-Zuweisung je Nutzer.
 *
 * Leitplanken spiegeln das Backend: die System-Rolle „admin" ist nicht editierbar/löschbar
 * (trägt immer alle Permissions, gesteuert übers IsAdmin-Flag), „member" nicht löschbar. Die
 * admin-Rollenmitgliedschaft wird NICHT hier verwaltet (folgt dem Admin-Toggle im Nutzer-Tab) —
 * die admin-Rolle erscheint daher in der Nutzer-Zuweisung nicht als Checkbox.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-admin-roles',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatCheckboxModule, IconLabelDirective, TranslatePipe, LoadingSpinnerComponent, HelpHintComponent,
  ],
  templateUrl: './admin-roles.component.html',
  styleUrl: './admin-roles.component.scss',
})
export class AdminRolesComponent implements OnInit {
  /** Key der System-Admin-Rolle (nicht editier-/löschbar, nicht in der Nutzer-Zuweisung). */
  static readonly ADMIN_KEY = 'admin';

  roles: Role[] = [];
  allPermissions: string[] = [];
  loading = false;
  /** Die Admin-Seite ist OnPush, und Angular 22 zeichnet nach einer HTTP-Antwort nicht von selbst neu: ohne
   *  markForCheck blieb der Tab per Direktlink (`/admin?tab=roles`) dauerhaft am Ladekreis (UI-Sweep 10.11.2026). */
  private readonly cdr = inject(ChangeDetectorRef);

  // Anlegen
  newKey = '';
  newName = '';
  newPerms = new Set<string>();
  creating = false;

  // Inline-Bearbeiten
  editingId: number | null = null;
  editName = '';
  editPerms = new Set<string>();
  savingRole = false;

  // Nutzer-Rollen-Zuweisung
  userSearch = '';
  userResults: AdminUser[] = [];
  private searchInput = new Subject<string>();
  searchingUsers = false;
  selectedUser: AdminUser | null = null;
  userRoleIds = new Set<number>();
  /** Erst nach erfolgreichem Laden true — der Server ERSETZT den Satz, ein Speichern auf leerem/fremdem
   *  Stand (Ladefehler, Antwort eines vorher gewählten Nutzers) entzöge sonst alle übrigen Rollen. */
  userRolesLoaded = false;
  savingUserRoles = false;

  // Gruppen-Rollen (0.589.0)
  /**
   * Gruppenliste der Admin-Seite (`AdminComponent.keptTabGroups`, F5-020): der Tab bleibt nach dem ersten Öffnen
   * bestehen, eine einmal selbst geladene Liste veraltete, sobald im Gruppen-Tab Gruppen angelegt oder gelöscht
   * wurden (neue nicht zuweisbar, gelöschte noch wählbar → 404). `null` = noch nie geladen. Verschwindet die gewählte
   * Gruppe, wird die Auswahl aufgehoben; bei einer Änderung kommen auch die Rollen neu (die Karten nennen ihre Gruppen).
   */
  @Input() set groups(value: GroupOption[] | null) {
    const changed = this.groupList !== null && value !== null;
    this.groupList = value;
    if (!value) return;
    if (this.selectedGroup) {
      const current = value.find(g => g.id === this.selectedGroup!.id);
      if (current) this.selectedGroup = current;
      else this.clearSelectedGroup();
    }
    if (changed) this.refreshRolesQuietly();
  }
  get groups(): GroupOption[] { return this.groupList ?? []; }
  private groupList: GroupOption[] | null = null;
  selectedGroup: GroupOption | null = null;
  groupRoleIds = new Set<number>();
  /** Wie {@link userRolesLoaded}: Speichern erst, wenn der Ist-Stand der gewählten Gruppe geladen ist. */
  groupRolesLoaded = false;
  savingGroupRoles = false;

  constructor(
    private admin: AdminService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private confirm: ConfirmService,
  ) {}

  ngOnInit(): void {
    this.loadRoles();
    this.admin.getPermissions().subscribe({ next: p => { this.allPermissions = p; this.cdr.markForCheck(); }, error: () => {} });
    this.searchInput.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      // catchError INNEN: ein fehlgeschlagener Such-Request darf den Strom nicht beenden — sonst
      // reagierte das Suchfeld bis zum Neuladen nicht mehr.
      switchMap(q => { this.searchingUsers = true; this.cdr.markForCheck(); return this.admin.getUsers(q, 1, 20).pipe(catchError(() => of(null))); }),
    ).subscribe(res => { if (res) this.userResults = res.items; this.searchingUsers = false; this.cdr.markForCheck(); });
  }

  loadRoles(): void {
    this.loading = true;
    this.admin.getRoles().subscribe({
      next: r => { this.roles = r; this.loading = false; this.cdr.markForCheck(); },
      error: () => { this.snackbar.info(this.translate.instant('admin.roles.loadError')); this.loading = false; this.cdr.markForCheck(); },
    });
  }

  /** Rollen ohne Lade-Spinner neu holen — das Formular (Entwurf, Bearbeitung) bleibt stehen. */
  private refreshRolesQuietly(): void {
    this.admin.getRoles().subscribe({ next: r => { this.roles = r; this.cdr.markForCheck(); }, error: () => {} });
  }

  /** Nur-lesbar: die admin-Rolle trägt implizit alle Permissions und wird nicht editiert. */
  isAdminRole(role: Role): boolean { return role.key === AdminRolesComponent.ADMIN_KEY; }

  /** i18n-Key für einen Permission-Schlüssel — Punkte werden zu „_", damit ngx-translate
   *  (das „." als Pfadtrenner deutet) den flachen Schlüssel findet: users.manage → perm.users_manage. */
  permKey(p: string): string { return 'admin.roles.perm.' + p.replace(/\./g, '_'); }

  // --- Anlegen --------------------------------------------------------
  toggleNewPerm(p: string): void {
    if (this.newPerms.has(p)) this.newPerms.delete(p); else this.newPerms.add(p);
  }

  get canCreate(): boolean { return this.createBlockedKey === null; }

  /** i18n-Schlüssel des Grunds, warum „Rolle anlegen“ gesperrt ist (DESIGN 5.4), `null` = frei. Ein ausgefüllter, aber
   *  ungültiger Schlüssel wird zuerst genannt — die Regeln errät sonst niemand. */
  get createBlockedKey(): string | null {
    const key = this.newKey.trim().toLowerCase();
    if (key && !/^[a-z][a-z0-9._-]{1,49}$/.test(key)) return 'admin.roles.badKey';
    return key && this.newName.trim() ? null : 'admin.roles.needKeyName';
  }

  createRole(): void {
    if (!this.canCreate || this.creating) return;
    this.creating = true;
    this.admin.createRole({
      key: this.newKey.trim().toLowerCase(),
      name: this.newName.trim(),
      permissions: [...this.newPerms],
    }).subscribe({
      next: () => {
        this.creating = false;
        this.cdr.markForCheck();
        this.newKey = ''; this.newName = ''; this.newPerms.clear();
        this.snackbar.info(this.translate.instant('admin.roles.created'));
        this.loadRoles();
      },
      error: err => {
        this.creating = false;
        this.cdr.markForCheck();
        this.snackbar.info(apiErrorText(err, this.translate, 'admin.roles.saveError'));
      },
    });
  }

  // --- Bearbeiten -----------------------------------------------------
  startEdit(role: Role): void {
    this.editingId = role.id;
    this.editName = role.name;
    this.editPerms = new Set(role.permissions);
  }

  cancelEdit(): void {
    this.editingId = null;
    this.editPerms.clear();
  }

  toggleEditPerm(p: string): void {
    if (this.editPerms.has(p)) this.editPerms.delete(p); else this.editPerms.add(p);
  }

  saveEdit(role: Role): void {
    if (this.savingRole) return;
    this.savingRole = true;
    this.admin.updateRole(role.id, { name: this.editName.trim(), permissions: [...this.editPerms] }).subscribe({
      next: () => {
        this.savingRole = false;
        this.cancelEdit();
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant('admin.roles.saved'));
        this.loadRoles();
      },
      error: err => {
        this.savingRole = false;
        this.cdr.markForCheck();
        this.snackbar.info(apiErrorText(err, this.translate, 'admin.roles.saveError'));
      },
    });
  }

  deleteRole(role: Role): void {
    if (role.isSystem) return;
    this.confirm.ask('admin.roles.confirmDelete', { name: role.name }, { confirm: this.translate.instant('common.delete') }).subscribe(ok => {
      if (!ok) return;
      this.admin.deleteRole(role.id).subscribe({
        next: () => { this.snackbar.info(this.translate.instant('admin.roles.deleted')); this.loadRoles(); },
        error: err => this.snackbar.info(apiErrorText(err, this.translate, 'admin.roles.saveError')),
      });
    });
  }

  // --- Gruppen-Zuweisung (0.589.0) ------------------------------------
  /** „Everyone" hat keine Mitgliedszeilen — eine Rolle dort wirkte nirgends (der Server lehnt sie ab). */
  get assignableGroups(): GroupOption[] { return this.groups.filter(g => !g.isEveryone); }

  selectGroup(group: GroupOption): void {
    this.selectedGroup = group;
    this.groupRoleIds = new Set();
    this.groupRolesLoaded = false;
    this.admin.getGroupRoles(group.id).subscribe({
      next: gr => {
        if (this.selectedGroup?.id !== group.id) return;   // veraltete Antwort einer vorher gewählten Gruppe
        this.groupRoleIds = new Set(gr.roleIds);
        this.groupRolesLoaded = true;
        this.cdr.markForCheck();
      },
      error: () => {
        if (this.selectedGroup?.id !== group.id) return;
        this.snackbar.info(this.translate.instant('admin.roles.loadError'));
      },
    });
  }

  private clearSelectedGroup(): void {
    this.selectedGroup = null;
    this.groupRoleIds = new Set();
    this.groupRolesLoaded = false;
  }

  toggleGroupRole(roleId: number): void {
    if (this.groupRoleIds.has(roleId)) this.groupRoleIds.delete(roleId); else this.groupRoleIds.add(roleId);
  }

  saveGroupRoles(): void {
    if (!this.selectedGroup || !this.groupRolesLoaded || this.savingGroupRoles) return;
    this.savingGroupRoles = true;
    this.admin.setGroupRoles(this.selectedGroup.id, [...this.groupRoleIds]).subscribe({
      next: () => {
        this.savingGroupRoles = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant('admin.roles.groupRolesSaved'));
        this.loadRoles();   // die Rollenkarten nennen ihre Gruppen
      },
      error: err => {
        this.savingGroupRoles = false;
        this.cdr.markForCheck();
        this.snackbar.info(apiErrorText(err, this.translate, 'admin.roles.saveError'));
      },
    });
  }

  // --- Nutzer-Zuweisung ----------------------------------------------
  onUserSearch(q: string): void { this.searchInput.next(q); }

  /** Rollen, die einem Nutzer zugewiesen werden können (admin-Rolle folgt dem IsAdmin-Flag). */
  get assignableRoles(): Role[] { return this.roles.filter(r => !this.isAdminRole(r)); }

  selectUser(user: AdminUser): void {
    this.selectedUser = user;
    this.userRoleIds = new Set();
    this.userRolesLoaded = false;
    this.admin.getUserRoles(user.id).subscribe({
      next: ur => {
        if (this.selectedUser?.id !== user.id) return;     // veraltete Antwort eines vorher gewählten Nutzers
        this.userRoleIds = new Set(ur.roleIds);
        this.userRolesLoaded = true;
        this.cdr.markForCheck();
      },
      error: () => {
        if (this.selectedUser?.id !== user.id) return;
        this.snackbar.info(this.translate.instant('admin.roles.loadError'));
      },
    });
  }

  toggleUserRole(roleId: number): void {
    if (this.userRoleIds.has(roleId)) this.userRoleIds.delete(roleId); else this.userRoleIds.add(roleId);
  }

  saveUserRoles(): void {
    if (!this.selectedUser || !this.userRolesLoaded || this.savingUserRoles) return;
    this.savingUserRoles = true;
    this.admin.setUserRoles(this.selectedUser.id, [...this.userRoleIds]).subscribe({
      next: () => {
        this.savingUserRoles = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant('admin.roles.userRolesSaved'));
        this.loadRoles(); // Mitgliederzahlen aktualisieren
      },
      error: () => {
        this.savingUserRoles = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant('admin.roles.saveError'));
      },
    });
  }
}
