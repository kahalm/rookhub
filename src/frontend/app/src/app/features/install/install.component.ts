import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { PwaInstallService } from '../../core/pwa-install.service';
import { QrCodeComponent } from '../../shared/qr-code/qr-code.component';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';

/**
 * Direktlink auf die APK des jeweils NEUESTEN GitHub-Releases — bewusst ohne
 * hartkodierten Tag, damit der Link nach jedem neuen Release automatisch auf die
 * aktuelle APK zeigt (Asset-Name muss `app-release-signed.apk` bleiben).
 */
export const APK_DOWNLOAD_URL =
  'https://github.com/kahalm/rookhub/releases/latest/download/app-release-signed.apk';

/**
 * Installationsseite (/install, offen). Bietet zwei Wege an, jeweils plattformabhängig:
 *
 *  1. PWA (steht OBEN, Codereview W5 UX-051): nativer Installieren-Button, wenn der Browser ihn
 *     anbietet (`beforeinstallprompt`); auf iOS Safari die manuelle „Zum Home-Bildschirm"-Anleitung;
 *     bereits installiert → Hinweis; sonst der MANUELLE Weg über das Browsermenü. Das Ereignis
 *     fehlt auch in Chrome (einmal weggeklickt, App schon installiert, kein Service Worker) — der
 *     frühere Text „öffne RookHub in Chrome" schickte genau diese Nutzer ins Leere. Auf Android,
 *     wo beide Wege gehen, ist sie als EMPFOHLEN markiert: kein Download, keine Sicherheitswarnung.
 *  2. Android-APK: Download + Anleitung, die Alternative. Nur unter Android installierbar → auf
 *     dem Desktop ein QR-Code zu dieser Seite (am Handy öffnen statt eine Datei zu übertragen),
 *     auf iOS nur der Hinweis; der Download bleibt überall verfügbar.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-install',
  standalone: true,
  imports: [CommonModule, MatCardModule, MatButtonModule, MatIconModule, TranslatePipe, QrCodeComponent, HelpHintComponent],
  template: `
    <div class="install-container">
      <header class="install-header">
        <h1>{{ 'install.pageTitle' | translate }}</h1>
        <p class="subtitle">{{ 'install.pageIntro' | translate }}</p>
      </header>

      <!-- PWA / Web-App -->
      <mat-card class="install-section pwa-section">
        <mat-card-header>
          <mat-card-title><mat-icon class="sec-icon">install_mobile</mat-icon>{{ 'install.pwa.title' | translate }}</mat-card-title>
        </mat-card-header>
        <mat-card-content>
          @if (pwa.isAndroid && !pwa.isInstalled()) {
            <p class="recommended"><mat-icon>verified</mat-icon>{{ 'install.pwa.recommended' | translate }}</p>
          }
          <p>{{ 'install.pwa.desc' | translate }}</p>
          @if (pwa.isInstalled()) {
            <p class="installed"><mat-icon>check_circle</mat-icon>{{ 'install.pwa.installed' | translate }}</p>
          } @else if (pwa.canInstallPwa()) {
            <button mat-flat-button color="primary" (click)="installPwa()">
              <mat-icon>install_desktop</mat-icon>{{ 'install.pwa.button' | translate }}
            </button>
          } @else if (pwa.isIOS) {
            <p class="ios-title">{{ 'install.pwa.iosTitle' | translate }}</p>
            <ol class="steps">
              <li>{{ 'install.pwa.ios1' | translate }}</li>
              <li>{{ 'install.pwa.ios2' | translate }}</li>
              <li>{{ 'install.pwa.ios3' | translate }}</li>
            </ol>
          } @else {
            <!-- d3-rk-install-karte-fliesstext: ein Satz sichtbar, die Anleitung (Browsermenü, Chrome/Edge) hinter dem ?
                 (DESIGN 2 Grundsatz 2: höchstens ein Satz Fließtext je Karte). -->
            <!-- d4-rk-hilfe-symbol-umbruch: U+00A0 statt Zeilenumbruch vor dem ? — sonst rutscht es allein in die nächste Zeile
                 (DESIGN 5.11: vor app-help-hint am Satzende ein geschütztes Leerzeichen). -->
            <p class="unavailable"><mat-icon>info</mat-icon><span>{{ 'install.pwa.unavailable' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'install.pwa.unavailableHelp' | translate" /></span></span></p>
          }
        </mat-card-content>
      </mat-card>

      <!-- Android-APK -->
      <mat-card class="install-section apk-section">
        <mat-card-header>
          <mat-card-title><mat-icon class="sec-icon">android</mat-icon>{{ 'install.apk.title' | translate }}</mat-card-title>
        </mat-card-header>
        <mat-card-content>
          <p>{{ 'install.apk.desc' | translate }}</p>
          @if (pwa.isAndroid) {
            <ol class="steps">
              <li>{{ 'install.apk.step1' | translate }}</li>
              <li>{{ 'install.apk.step2' | translate }}</li>
              <li>{{ 'install.apk.step3' | translate }}</li>
            </ol>
            <!-- EINE Primaeraktion (UX-052): bietet der Browser die Web-App an, ist die APK nur die Alternative. -->
            @if (pwa.canInstallPwa()) {
              <a mat-stroked-button [href]="apkUrl" target="_blank" rel="noopener noreferrer" download>
                <mat-icon>download</mat-icon>{{ 'install.apk.download' | translate }}
              </a>
            } @else {
              <a mat-flat-button color="primary" [href]="apkUrl" target="_blank" rel="noopener noreferrer" download>
                <mat-icon>download</mat-icon>{{ 'install.apk.download' | translate }}
              </a>
            }
          } @else {
            <p class="unavailable"><mat-icon>info</mat-icon>{{ 'install.apk.unavailable' | translate }}</p>
            @if (!pwa.isIOS) {
              <div class="qr">
                <app-qr-code [data]="installUrl" [width]="160" />
                <p>{{ 'install.apk.qrHint' | translate }}</p>
              </div>
            }
            <a mat-stroked-button [href]="apkUrl" target="_blank" rel="noopener noreferrer" download>
              <mat-icon>download</mat-icon>{{ 'install.apk.downloadAnyway' | translate }}
            </a>
          }
        </mat-card-content>
      </mat-card>
    </div>
  `,
  styles: [`
    .install-container { max-width: 680px; margin: 0 auto; padding: 1rem; }
    .install-header { text-align: center; margin-bottom: 1rem; }
    .install-header h1 { margin: 0 0 0.25rem; }
    .subtitle { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin: 0; }
    .install-section { margin-bottom: 1rem; }
    mat-card-title { display: flex; align-items: center; }
    .sec-icon { margin-right: 8px; }
    .steps { margin: 0 0 1rem; padding-left: 1.25rem; }
    .steps li { margin-bottom: 0.5rem; }
    .ios-title { font-weight: 500; margin-bottom: 0.5rem; }
    .unavailable, .installed { display: flex; align-items: center; gap: 6px; font-size: 0.9rem; }
    .unavailable { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    /* Ohne das staucht der Flex-Zeilenumbruch das Symbol zu einem halben „i“ bzw. am Handy zu „(“ (UX-052). */
    .unavailable mat-icon, .installed mat-icon, .recommended mat-icon { flex-shrink: 0; }
    .installed { color: var(--rh-success); }
    .recommended { display: flex; align-items: center; gap: 6px; font-weight: 500; margin: 0 0 0.5rem; }
    .qr { display: flex; align-items: center; gap: 12px; margin: 0 0 1rem; flex-wrap: wrap; }
    .qr p { flex: 1 1 200px; margin: 0; }
    a[mat-flat-button] mat-icon, a[mat-stroked-button] mat-icon,
    button mat-icon { margin-right: 4px; vertical-align: middle; }
  `]
})
export class InstallComponent {
  readonly pwa = inject(PwaInstallService);
  readonly apkUrl = APK_DOWNLOAD_URL;
  /** Ziel des QR-Codes am Desktop: dieselbe Seite, am Handy geöffnet. */
  readonly installUrl = `${inject(DOCUMENT).location?.origin ?? ''}/install`;

  installPwa(): void {
    void this.pwa.promptInstall();
  }
}
