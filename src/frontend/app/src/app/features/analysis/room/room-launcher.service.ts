import { formatDate } from '@angular/common';
import { Injectable, Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { RoomCreateDialogComponent } from './room-create-dialog.component';
import { RoomLaunch } from './room-launch';
import { pctLocale } from '../../../shared/format/pct';

/** `inject(Injector)`, außerhalb eines Injektionskontexts `null` (Komponenten, die Specs per `new` bauen). */
export function roomInjectorOrNull(): Injector | null {
  try { return inject(Injector); } catch { return null; }
}

/**
 * Der eine Weg in einen neuen Analyseraum (1.103.0) für jedes Brett: Dialog „Name des Raums“ (Vorschlag des Einstiegs),
 * anlegen, dann in den Raum — dort öffnet der Teilen-Dialog (Link + QR-Code) von selbst. Ohne Namensvorschlag gilt
 * „Analyse <Datum>“.
 */
@Injectable({ providedIn: 'root' })
export class RoomLauncherService {
  private readonly injector = inject(Injector);

  /** Standardname, wenn der Einstieg nichts Besseres weiß. */
  fallbackTitle(): string {
    const translate = this.injector.get(TranslateService);
    const lang = translate.currentLang() || 'de';
    let date: string;
    try { date = formatDate(new Date(), 'mediumDate', pctLocale(lang)); }
    catch { date = new Date().toISOString().slice(0, 10); }
    return translate.instant('analysisRoom.defaultTitle', { date });
  }

  open(launch: RoomLaunch): void {
    const data: RoomLaunch = { ...launch, title: launch.title?.trim() || this.fallbackTitle() };
    const router = this.injector.get(Router), from = router.url;
    this.injector.get(MatDialog).open(RoomCreateDialogComponent, { data, autoFocus: 'dialog', maxWidth: '94vw' })
      .afterClosed().subscribe((r: { token: string } | null | undefined) => {
        if (r?.token) void router.navigate(['/analysis/room', r.token], { state: { share: true, from } });
      });
  }
}
