import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { catchError, map, of } from 'rxjs';
import { MenuService } from '../../core/menu.service';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';

/** Weggeklickter Hinweis je Konto und Gerät — übersteht das Abmelden, gilt aber nicht für andere Konten am Gerät. */
const HINT_OFF_PREFIX = 'rookhub_courses_hint_off_';

export function isCourseImportHintOff(userId: number | undefined): boolean {
  return readRaw(localStore(), `${HINT_OFF_PREFIX}${userId ?? 0}`) === '1';
}

export function setCourseImportHintOff(userId: number | undefined): void {
  writeRaw(localStore(), `${HINT_OFF_PREFIX}${userId ?? 0}`, '1');
}

/** Startseite: angemeldet stehen dort die eigenen Kurse. */
export const CHESSABLE_URL = 'https://www.chessable.com/';

/**
 * „So kommen deine Kurse hierher“ oben in der Kursliste, für Nutzer ohne eigenen Kurs (entscheidet die Liste).
 * Nennt nur Wege, die dem Konto offenstehen: Chessable über RepCheck (Menüpunkt `chessable`), PGN mit Eröffnungen
 * (Menüpunkt `repertoires`), PGN mit Aufgaben (Hochladen-Dialog der Liste). Ist RepCheck schon verbunden (gültiger
 * Extension-Token), bleibt nur der letzte Schritt. Der Hauptknopf führt sonst auf /chessable, nicht direkt in den
 * Store: dort steht, warum der Weg über die Erweiterung läuft. Die Sperr-Warnung zeigt RepCheck vor dem Holen selbst.
 */
@Component({
  selector: 'app-course-import-hint',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    @if (connected() !== undefined) {
      <section class="import-hint" aria-labelledby="import-hint-title">
        <div class="ih-head">
          <mat-icon class="ih-icon" aria-hidden="true">move_to_inbox</mat-icon>
          <h2 id="import-hint-title">{{ 'courses.importHint.title' | translate }}</h2>
          <button mat-icon-button type="button" class="ih-close" (click)="dismissed.emit()"
                  [appIconLabel]="'courses.importHint.hide' | translate"><mat-icon>close</mat-icon></button>
        </div>
        @if (chessable()) {
          @if (connected()) {
            <p class="ih-connected">{{ 'courses.importHint.connected' | translate }}</p>
            <p>{{ 'courses.importHint.stepFetch' | translate }}</p>
          } @else {
            <ol>
              <li>{{ 'courses.importHint.stepInstall' | translate }}</li>
              <li>{{ 'courses.importHint.stepConnect' | translate }}</li>
              <li>{{ 'courses.importHint.stepFetch' | translate }}</li>
            </ol>
          }
          @if (repertoires()) { <p class="ih-note">{{ 'courses.importHint.where' | translate }}</p> }
          @if (connected()) {
            <a mat-flat-button color="primary" class="ih-main" [href]="chessableUrl" target="_blank" rel="noopener noreferrer">
              <mat-icon>open_in_new</mat-icon> {{ 'courses.importHint.openChessable' | translate }}
            </a>
          } @else {
            <a mat-flat-button color="primary" class="ih-main" routerLink="/chessable">
              <mat-icon>extension</mat-icon> {{ 'courses.importHint.getRepCheck' | translate }}
            </a>
          }
        }
        <div class="ih-pgn">
          <span>{{ 'courses.importHint.pgn' | translate }}</span>
          @if (repertoires()) {
            <a mat-button class="ih-openings" routerLink="/repertoires">{{ 'courses.importHint.pgnOpenings' | translate }}</a>
          }
          @if (chessable()) {
            <button mat-button type="button" class="ih-upload" (click)="upload.emit()">{{ 'courses.importHint.pgnPuzzles' | translate }}</button>
          } @else {
            <button mat-flat-button color="primary" type="button" class="ih-upload" (click)="upload.emit()">{{ 'courses.importHint.pgnPuzzles' | translate }}</button>
          }
        </div>
      </section>
    }
  `,
  styles: [`
    .import-hint { margin: 0 0 1.25rem; padding: 8px 16px 8px; border-radius: 8px;
      background: color-mix(in srgb, var(--rh-info) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--rh-info) 35%, transparent); }
    .ih-head { display: flex; align-items: center; gap: 8px; }
    .ih-head h2 { flex: 1 1 auto; min-width: 0; margin: 0; font-size: 1.15rem; font-weight: 600; line-height: 1.3; }
    .ih-icon { flex: 0 0 auto; color: var(--rh-info); }
    .ih-close { flex: 0 0 auto; margin-right: -12px; }
    ol { margin: 2px 0 8px; padding-left: 1.4rem; }
    li { margin: 2px 0; }
    li, p { line-height: 1.4; max-width: 75ch; }
    p { margin: 0 0 8px; }
    .ih-connected { font-weight: 500; }
    .ih-note { font-size: 0.9rem; color: var(--mat-sys-on-surface-variant); }
    .ih-pgn { display: flex; flex-wrap: wrap; align-items: center; margin-top: 4px; font-size: 0.9rem; }
    .ih-pgn > span { margin-right: 4px; }
    @media (max-width: 599.98px) {
      .import-hint { padding: 4px 12px 4px; }
      .ih-main { width: 100%; }
      li, p { font-size: 0.95rem; }
      .ih-pgn > span { flex: 1 0 100%; margin-top: 4px; }
      .ih-pgn .mat-mdc-button { padding: 0 8px; margin-left: -8px; margin-right: 8px; }
    }
  `]
})
export class CourseImportHintComponent {
  /** × geklickt — die Liste merkt es sich und blendet den Hinweis aus. */
  readonly dismissed = output<void>();
  /** „Aufgaben: als Kurs hochladen“ — die Liste öffnet ihren Hochladen-Dialog. */
  readonly upload = output<void>();

  readonly chessableUrl = CHESSABLE_URL;
  private readonly menu = toSignal(inject(MenuService).visible$, { initialValue: new Set<string>() });
  readonly chessable = computed(() => this.menu().has('chessable'));
  readonly repertoires = computed(() => this.menu().has('repertoires'));

  /** Ist RepCheck mit diesem Konto verbunden? `undefined` = Antwort steht aus (solange nichts zeigen, sonst springt der
   *  Text um); scheitert der Abruf, gilt „nicht verbunden“ — dann stehen alle Schritte da. */
  readonly connected = toSignal(
    inject(HttpClient).get<{ scope: string; expiresAt: string | null }[]>('/api/profile/tokens').pipe(
      map(tokens => tokens.some(t => t.scope === 'extension' && (!t.expiresAt || Date.parse(t.expiresAt) > Date.now()))),
      catchError(() => of(false))));
}
