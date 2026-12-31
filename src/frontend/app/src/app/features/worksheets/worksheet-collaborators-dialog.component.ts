import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { Observable } from 'rxjs';
import {
  SHARE_DIALOG_IMPORTS, SHARE_DIALOG_STYLES, SHARE_DIALOG_TEMPLATE,
  ShareBatchResult, ShareRecipient, ShareWithFriendsDialogBase,
} from '../../shared/share-with-friends/share-with-friends-dialog.base';
import { WorksheetService } from './worksheet.service';

export interface WorksheetCollaboratorsDialogData {
  worksheetId: number;
  worksheetName: string;
}

/**
 * „Mitbearbeiter“ eines Aufgabenblatts (1.144.0): dieselbe Mechanik wie Kurs/Repertoire teilen
 * (`ShareWithFriendsDialogBase`), dazu die Nutzersuche — ein Trainer teilt sein Blatt auch mit Kollegen,
 * die (noch) nicht seine Freunde sind. Mitbearbeiter dürfen alles außer löschen, öffentlich teilen und
 * diese Liste pflegen.
 */
@Component({
  // OnPush: die Basis markiert nach jeder asynchronen Antwort selbst (markForCheck).
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-worksheet-collaborators-dialog',
  standalone: true,
  imports: SHARE_DIALOG_IMPORTS,
  template: SHARE_DIALOG_TEMPLATE,
  styles: [SHARE_DIALOG_STYLES],
})
export class WorksheetCollaboratorsDialogComponent extends ShareWithFriendsDialogBase {
  readonly data = inject<WorksheetCollaboratorsDialogData>(MAT_DIALOG_DATA);
  private worksheets = inject(WorksheetService);

  protected readonly i18nPrefix = 'worksheets.collab';
  protected readonly titleKey = 'worksheets.collab.title';
  protected override readonly searchUsers = true;
  get targetName(): string { return this.data.worksheetName; }

  protected loadRecipients(): Observable<ShareRecipient[]> {
    return this.worksheets.collaborators(this.data.worksheetId);
  }

  protected shareWith(userIds: number[]): Observable<ShareBatchResult> {
    return this.worksheets.addCollaborators(this.data.worksheetId, userIds);
  }

  protected unshareFrom(userId: number): Observable<void> {
    return this.worksheets.removeCollaborator(this.data.worksheetId, userId);
  }
}
