import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthResponse } from './auth.service';

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  isAdmin: boolean;
  createdAt: string;
  groups: string[];
  /** Gesperrt bis (ISO-UTC), nur solange die Sperre läuft; unbefristet = Jahr 9999 (F5-011/P-4). */
  lockedUntil?: string | null;
}

/** Antwort von `POST /api/admin/users/{id}/password-reset-link`. */
export interface PasswordResetLink {
  link: string;
  expiresAt: string;
}

/** RBAC: eine Rolle mit ihren Permission-Schlüsseln + Mitgliederzahl. */
export interface Role {
  id: number;
  key: string;
  name: string;
  /** System-Rollen (admin/member) sind nicht löschbar; admins Permission-Menge nicht editierbar. */
  isSystem: boolean;
  permissions: string[];
  memberCount: number;
  /** Gruppen, deren Mitglieder diese Rolle haben (0.589.0). */
  groups?: string[];
}

export interface CreateRole {
  key: string;
  name: string;
  permissions: string[];
}

export interface UpdateRole {
  name: string;
  permissions: string[];
}

export interface UserRoles {
  userId: number;
  roleIds: number[];
}

export interface PagedResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface Book {
  id: number;
  fileName: string;
  displayName: string;
  difficulty: string | null;
  rating: number | null;
  minElo: number | null;
  maxElo: number | null;
  tags: string | null;
  description: string | null;
  forDaily: boolean;
  forRandom: boolean;
  forBlind: boolean;
  /** Öffentlich = ohne Registrierung als Kurs über den Direkt-Link nutzbar. */
  isPublic: boolean;
  /** Optionaler Kurz-Alias eines öffentlichen Kurses (Kurz-URL /{slug}); null = keiner. */
  publicSlug: string | null;
  /** Auf der Kinderseite als Kurs angeboten (öffnet die Aufgaben dort ohne Anmeldung). */
  forKids: boolean;
  /** Eigene Titel auf KidHub je Sprache (de/en/hr/hu); fehlt eine, gilt Englisch bzw. der Buchname. */
  kidsTitles?: Record<string, string>;
  /** Art des Buchs fürs Trainingsziel-Routing der Kurszeit. */
  kind: 'Puzzle' | 'Study';
  puzzleCount: number;
  /** Besitzer eines privaten Buchs (Nutzer-Import/-Upload); null = globales Buch (N9-010). */
  ownerUserId?: number | null;
  /** Benutzername des Besitzers — unterscheidet gleichnamige Kopien verschiedener Nutzer. */
  ownerName?: string | null;
  /** Gruppen-Ids, die dieses Buch als Kurs sehen dürfen. */
  accessGroupIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface UpdateBook {
  displayName?: string;
  difficulty?: string | null;
  rating?: number | null;
  /** Elo-Grenzen: undefined/null = unverändert, 0 = Grenze entfernen. */
  minElo?: number | null;
  maxElo?: number | null;
  tags?: string | null;
  description?: string | null;
  forDaily?: boolean;
  forRandom?: boolean;
  forBlind?: boolean;
  isPublic?: boolean;
  forKids?: boolean;
  /** Kindertitel je Sprache — ersetzt alle; leerer Wert = keiner in der Sprache; undefined = unverändert. */
  kidsTitles?: Record<string, string>;
  /** Kurz-Alias setzen; Leerstring entfernt ihn, undefined lässt ihn unverändert. */
  publicSlug?: string | null;
  kind?: 'Puzzle' | 'Study';
}

export interface BookImportResult {
  books: { bookId: number; fileName: string; imported: number; skipped: number; invalid: number }[];
  totalImported: number;
  totalSkipped: number;
  totalInvalid: number;
}

/**
 * Eine Gruppe als Auswahl (`GET /api/admin/groups/options`, F5-005-Nachlauf): für alle, die Gruppen nur ZUORDNEN
 * (catalog.manage, menu.manage, roles.manage, books.manage) — ohne Mitglieder, Beschreibung, Verschachtelung.
 */
export interface GroupOption {
  id: number;
  name: string;
  /** System-Gruppe „Everyone". */
  isEveryone?: boolean;
  /** Mitgliederzahl inkl. geerbter (der Rollen-Tab zeigt sie). */
  memberCount: number;
}

export interface Group extends GroupOption {
  description: string | null;
  createdAt: string;
  /** System-Gruppe „Everyone": jeder implizit Mitglied; nicht löschbar/mitgliedsänderbar. */
  isEveryone?: boolean;
  /** Direkt enthaltene Gruppen — deren Mitglieder zählen hier mit (auch in {@link memberCount}). */
  includedGroupIds?: number[];
}

export interface GroupMember {
  userId: number;
  username: string;
  /** Direkt eingetragen (entfernbar); `false` = nur über {@link via} geerbt. */
  direct?: boolean;
  /** Enthaltene Gruppen, über die das Konto (auch) dazugehört. */
  via?: string[];
}

export interface AdminConfig {
  kibanaUrl: string;
}

/** Tagespuzzle-Zuordnung (Auszug aus dem BookPuzzleDto), wie sie das Admin-UI anzeigt. */
export interface DailyPuzzleInfo {
  id: number;
  lineId: string;
  bookFileName: string;
  bookTitle?: string;
  title: string | null;
  difficulty: string | null;
  bookRating: number | null;
}

/** Trainingsziel-Vorlage einer Gruppe (Puzzles/Buch = Min/Tag, Spielen = Partien/Woche + Wochenziel Tage). */
export interface GroupTrainingGoal {
  /** Tagesziel Trainingszeit in Minuten — gemeinsamer Topf aller Quellen. */
  dailyMinutes: number;
  /** Wochenziel: Anzahl Rapid-/Classical-Partien pro ISO-Woche. */
  playGames: number;
  weeklyDaysTarget: number;
  source: 'none' | 'group' | 'personal';
  groupName: string | null;
}

/** Sichtbarkeitsstufe eines Menüeintrags (serialisiert wie das Server-Enum). */
export type MenuVisibilityLevel = 'All' | 'Registered' | 'Groups' | 'Admin';

export interface MenuItemConfig {
  key: string;
  level: MenuVisibilityLevel;
  groupIds: number[];
}

@Injectable({ providedIn: 'root' })
export class AdminService {
  constructor(private http: HttpClient) {}

  /** Konfigurationswerte fürs Admin-UI (Kibana-Link aus dem Server-Env). */
  getConfig(): Observable<AdminConfig> {
    return this.http.get<AdminConfig>('/api/admin/config');
  }

  /** Nutzerliste (max. 100 je Seite). `sort='createdDesc'` liefert die neuesten Konten zuerst (Mitglieder-Vorschläge). */
  getUsers(search = '', page = 1, pageSize = 20, sort?: 'createdDesc'): Observable<PagedResult<AdminUser>> {
    const params: Record<string, string> = { search, page: page.toString(), pageSize: pageSize.toString() };
    if (sort) params['sort'] = sort;
    return this.http.get<PagedResult<AdminUser>>('/api/admin/users', { params });
  }

  deleteUser(id: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/users/${id}`);
  }

  /** Admin-Recht auf einen Soll-Wert setzen — idempotent, ein Doppelklick entzieht es nicht wieder (F5-013). */
  setAdmin(id: number, isAdmin: boolean): Observable<AdminUser> {
    return this.http.put<AdminUser>(`/api/admin/users/${id}/admin`, { isAdmin });
  }

  /** Sperren bis `until` (ISO; `null` = unbefristet), optional mit Grund fürs Protokoll (P-4). */
  lockUser(id: number, until: string | null, reason?: string | null): Observable<AdminUser> {
    return this.http.post<AdminUser>(`/api/admin/users/${id}/lock`, { until, reason: reason || null });
  }

  /** Sperre aufheben (idempotent). */
  unlockUser(id: number): Observable<AdminUser> {
    return this.http.delete<AdminUser>(`/api/admin/users/${id}/lock`);
  }

  /** „Als Nutzer einsteigen": liefert ein Impersonation-Token für den Zielnutzer. */
  impersonate(id: number): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`/api/admin/users/${id}/impersonate`, {});
  }

  /** Einmaliger Reset-Link (24 h) für Konten ohne E-Mail (UX-002): der Admin gibt ihn weiter, die Person setzt
   *  selbst ein neues Passwort. `expiresAt` ist ISO-UTC. */
  createPasswordResetLink(id: number): Observable<PasswordResetLink> {
    return this.http.post<PasswordResetLink>(`/api/admin/users/${id}/password-reset-link`, {});
  }

  // --- Rollen & Berechtigungen (RBAC) ----------------------------------
  getRoles(): Observable<Role[]> {
    return this.http.get<Role[]>('/api/admin/roles');
  }

  /** Alle im Code definierten Permission-Schlüssel (Basis der Checkbox-Auswahl). */
  getPermissions(): Observable<string[]> {
    return this.http.get<string[]>('/api/admin/roles/permissions');
  }

  createRole(dto: CreateRole): Observable<Role> {
    return this.http.post<Role>('/api/admin/roles', dto);
  }

  updateRole(id: number, dto: UpdateRole): Observable<Role> {
    return this.http.put<Role>(`/api/admin/roles/${id}`, dto);
  }

  deleteRole(id: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/roles/${id}`);
  }

  getUserRoles(userId: number): Observable<UserRoles> {
    return this.http.get<UserRoles>(`/api/admin/users/${userId}/roles`);
  }

  /** Rollen einer Gruppe — alle Mitglieder haben sie, live (0.589.0). */
  getGroupRoles(groupId: number): Observable<{ groupId: number; roleIds: number[] }> {
    return this.http.get<{ groupId: number; roleIds: number[] }>(`/api/admin/groups/${groupId}/roles`);
  }

  setGroupRoles(groupId: number, roleIds: number[]): Observable<void> {
    return this.http.put<void>(`/api/admin/groups/${groupId}/roles`, { roleIds });
  }

  setUserRoles(userId: number, roleIds: number[]): Observable<void> {
    return this.http.put<void>(`/api/admin/users/${userId}/roles`, { roleIds });
  }

  // --- Buch-Puzzles -----------------------------------------------------
  getBooks(): Observable<Book[]> {
    return this.http.get<Book[]>('/api/admin/books');
  }

  updateBook(id: number, dto: UpdateBook): Observable<Book> {
    return this.http.put<Book>(`/api/admin/books/${id}`, dto);
  }

  deleteBook(id: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/books/${id}`);
  }

  updateBookGroups(id: number, groupIds: number[]): Observable<number[]> {
    return this.http.put<number[]>(`/api/admin/books/${id}/groups`, { groupIds });
  }

  importBooks(files: FileList | File[]): Observable<BookImportResult> {
    const form = new FormData();
    for (const f of Array.from(files)) form.append('files', f, f.name);
    return this.http.post<BookImportResult>('/api/admin/books/import', form);
  }

  /** Stößt den einmaligen Backfill der normalisierten Puzzle-Tag-Tabelle an (Hintergrund-Job). */
  backfillPuzzleTags(): Observable<{ message: string }> {
    return this.http.post<{ message: string }>('/api/admin/puzzles/backfill-tags', {});
  }

  // --- Tagespuzzle ------------------------------------------------------
  /** Aktuell zugeordnetes Tagespuzzle eines UTC-Datums (yyyyMMdd oder 'today'). */
  getDailyPuzzle(date: string): Observable<DailyPuzzleInfo> {
    return this.http.get<DailyPuzzleInfo>(`/api/book-puzzles/daily/${date}`);
  }

  /** Generiert das Tagespuzzle eines Datums neu; mustert das bisherige aus. */
  regenerateDailyPuzzle(date: string): Observable<DailyPuzzleInfo> {
    return this.http.post<DailyPuzzleInfo>(`/api/admin/book-puzzles/daily/${date}/regenerate`, {});
  }

  // --- Menü-Sichtbarkeit ------------------------------------------------
  getMenuConfig(): Observable<MenuItemConfig[]> {
    return this.http.get<MenuItemConfig[]>('/api/admin/menu');
  }

  saveMenuConfig(items: MenuItemConfig[]): Observable<MenuItemConfig[]> {
    return this.http.put<MenuItemConfig[]>('/api/admin/menu', items);
  }

  // --- Gruppen ----------------------------------------------------------
  getGroups(): Observable<Group[]> {
    return this.http.get<Group[]>('/api/admin/groups');
  }

  /** Nur Id, Name, isEveryone, memberCount je Gruppe — erreichbar mit groups/catalog/menu/roles/books.manage (die volle Liste braucht groups.manage). */
  getGroupOptions(): Observable<GroupOption[]> {
    return this.http.get<GroupOption[]>('/api/admin/groups/options');
  }

  createGroup(name: string, description: string | null): Observable<Group> {
    return this.http.post<Group>('/api/admin/groups', { name, description });
  }

  deleteGroup(id: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/groups/${id}`);
  }

  getGroupMembers(groupId: number): Observable<GroupMember[]> {
    return this.http.get<GroupMember[]>(`/api/admin/groups/${groupId}/members`);
  }

  addGroupMember(groupId: number, userId: number): Observable<void> {
    return this.http.post<void>(`/api/admin/groups/${groupId}/members/${userId}`, {});
  }

  removeGroupMember(groupId: number, userId: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/groups/${groupId}/members/${userId}`);
  }

  /** Gruppe `includedId` in Gruppe `groupId` aufnehmen: deren Mitglieder gelten dann auch dort. */
  addGroupInclusion(groupId: number, includedId: number): Observable<void> {
    return this.http.post<void>(`/api/admin/groups/${groupId}/includes/${includedId}`, {});
  }

  removeGroupInclusion(groupId: number, includedId: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/groups/${groupId}/includes/${includedId}`);
  }

  // --- Trainingsziel-Vorlage je Gruppe ----------------------------------
  getGroupTrainingGoal(groupId: number): Observable<GroupTrainingGoal> {
    return this.http.get<GroupTrainingGoal>(`/api/admin/groups/${groupId}/training-goal`);
  }

  setGroupTrainingGoal(groupId: number, goal: { dailyMinutes: number; playGames: number; weeklyDaysTarget: number }): Observable<GroupTrainingGoal> {
    return this.http.put<GroupTrainingGoal>(`/api/admin/groups/${groupId}/training-goal`, goal);
  }

  deleteGroupTrainingGoal(groupId: number): Observable<void> {
    return this.http.delete<void>(`/api/admin/groups/${groupId}/training-goal`);
  }
}
