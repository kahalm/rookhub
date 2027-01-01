import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentType } from '@angular/cdk/portal';
import { TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { CreateTokenDialogComponent } from './profile/api-tokens.component';
import { CalcEditionDialogComponent } from './courses/calc-edition-dialog.component';
import { inFrame } from '../testing/phone-frame';

/**
 * Gesperrter Dialogknopf mit Grund (DESIGN 5.6, d8-rk-dialog-aktionen-umbruch / d8-rk-dialog-aktionen-zweite-zeile /
 * d8-rk-ausgabe-dialog-grund-umbruch): der Grund `.why` steht links in der Knopfleiste und schrumpft — die globale Regel
 * in styles.scss. Vorher behielt er seine volle Textbreite, und der Hauptknopf rutschte allein in Zeile 2.
 */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatIconModule],
  template: `
    <h2 mat-dialog-title>Wochenpost aus Buch-Kapitel</h2>
    <mat-dialog-content>Inhalt</mat-dialog-content>
    <mat-dialog-actions align="end">
      <span class="why" role="status">Erst ein Buch und ein Kapitel wählen.</span>
      <button mat-button class="cancel">Abbrechen</button>
      <button mat-flat-button color="primary" class="main" disabled><mat-icon>add</mat-icon> Anlegen</button>
    </mat-dialog-actions>
  `,
})
class WhyDialogHostComponent {}

/** Wie „Neues Woodpecker-Training“ mit festem Satz: drei Knöpfe hinter dem Grund (d13-rk-woodpecker-dialog-grund-gequetscht). */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title>Neues Woodpecker-Training</h2>
    <mat-dialog-content>Inhalt</mat-dialog-content>
    <mat-dialog-actions align="end">
      <span class="why" role="status">Wähle mindestens einen Kurs oder ein Kapitel.</span>
      <button mat-button>Abbrechen</button>
      <button mat-button disabled>Nur Sammlung speichern</button>
      <button mat-flat-button color="primary" disabled>Training starten</button>
    </mat-dialog-actions>
  `,
})
class WhyThreeButtonsHostComponent {}

/** Wie Woodpecker „Zeit ist um“ (440 px): die Knöpfe passen nicht in eine Zeile (d14-rk-dialogknoepfe-kleben). */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title>Zyklus 1: Zeit ist um</h2>
    <mat-dialog-content>Inhalt</mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button>Später</button>
      <button mat-stroked-button class="side">Zyklus abschließen</button>
      <button mat-flat-button color="primary" class="main">Um 6 Tage verlängern</button>
    </mat-dialog-actions>
  `,
})
class WrappingButtonsHostComponent {}

/** Wie „Teilen“ einer Partie: Hauptknopf nicht als Letzter, dazu Löschen links mit Abstandhalter. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <mat-dialog-content>Inhalt</mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button>Löschen</button>
      <span class="spacer" style="flex: 1"></span>
      <span class="why" role="status">Erst einen Namen eingeben.</span>
      <button mat-flat-button class="main">Speichern</button>
      <button mat-button>Schließen</button>
    </mat-dialog-actions>
  `,
})
class MainInTheMiddleHostComponent {}

const top = (sel: string) => (document.querySelector(`.cdk-overlay-container ${sel}`) as HTMLElement).getBoundingClientRect().top;

describe('Dialog-Knopfleiste mit Grund (styles.scss, DESIGN 5.6)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })] });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', {
      common: { cancel: 'Abbrechen', save: 'Speichern', delete: 'Löschen', days: 'Tage' },
      weekly: { fields: { time: 'Uhrzeit' } },
      profile: { tokens: { dialog: { needName: 'Erst einen Namen eingeben.', create: 'Erstellen', title: 'Neuer API-Token' } } },
      calc: { series: { publishRequired: 'Erst den Freigabe-Zeitpunkt wählen.', publishAt: 'Freigabe-Zeitpunkt',
        newEdition: 'Neue Ausgabe', editEdition: 'Ausgabe bearbeiten', videoUrl: 'Video-Link' } },
    });
    t.use('de');
  });
  afterEach(async () => {
    TestBed.inject(MatDialog).closeAll();
    await Promise.resolve();
  });

  async function open<T>(cmp: ComponentType<T>, config: object) {
    TestBed.inject(MatDialog).open(cmp, { maxWidth: '94vw', ...config });
    for (let i = 0; i < 3; i++) { TestBed.tick(); await new Promise(r => setTimeout(r, 30)); }
  }

  it('Wochenpost-Muster (480 px): Grund bricht in sich um, „Abbrechen“ und „Anlegen“ bleiben in Zeile 1', async () => {
    await open(WhyDialogHostComponent, { width: '480px' });
    const why = document.querySelector('.cdk-overlay-container .why') as HTMLElement;
    const s = getComputedStyle(why);
    expect(s.flexGrow).toBe('1');
    expect(s.minWidth).toBe('0px');
    // Farbe = on-surface-variant (Ton von mat-hint), gemessen gegen eine Probe im selben Dialog.
    const probe = document.createElement('span');
    probe.style.color = 'var(--mat-sys-on-surface-variant)';
    why.parentElement!.appendChild(probe);
    expect(s.color).toBe(getComputedStyle(probe).color);
    probe.remove();
    expect(top('.main')).toBe(top('.cancel'));
    // Der Grund steht in derselben Zeile wie die Knöpfe, nicht darüber.
    expect(why.getBoundingClientRect().top).toBeLessThan((document.querySelector('.cdk-overlay-container .cancel') as HTMLElement)
      .getBoundingClientRect().bottom);
  });

  it('Token-Dialog (420 px): „Erstellen“ steht neben „Abbrechen“, nicht allein darunter', async () => {
    await open(CreateTokenDialogComponent, { width: '420px' });
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container mat-dialog-actions button'));
    expect(buttons.length).toBe(2);
    expect(document.querySelector('.cdk-overlay-container mat-dialog-actions .why')?.textContent).toContain('Erst einen Namen');
    expect(buttons[0].getBoundingClientRect().top).toBe(buttons[1].getBoundingClientRect().top);
  });

  it('Ausgabe-Dialog mit Löschen (440 px): der Grund bekommt eine eigene Zeile über den Knöpfen, die Knöpfe bleiben zusammen', async () => {
    await open(CalcEditionDialogComponent, { width: '440px', data: { chapter: 'KW 7',
      edition: { id: 1, bookId: 2, chapter: 'KW 7', videoUrl: null, publishAt: 'kaputt', testerPreviewAt: null, released: false } } });
    const why = document.querySelector('.cdk-overlay-container mat-dialog-actions .why') as HTMLElement;
    expect(why).not.toBeNull();
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container mat-dialog-actions button'));
    expect(buttons.length).toBe(3);   // Löschen, Abbrechen, Speichern
    const tops = buttons.map(b => b.getBoundingClientRect().top);
    expect(new Set(tops).size).toBe(1);
    expect(why.getBoundingClientRect().bottom).toBeLessThanOrEqual(tops[0] + 1);
  });

  it('drei Knöpfe hinter dem Grund (560 px): Grund in eigener Zeile darüber, Knöpfe in einer Zeile (d13)', async () => {
    await open(WhyThreeButtonsHostComponent, { width: '560px' });
    const why = document.querySelector('.cdk-overlay-container mat-dialog-actions .why') as HTMLElement;
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container mat-dialog-actions button'));
    expect(buttons.length).toBe(3);
    const tops = buttons.map(b => b.getBoundingClientRect().top);
    expect(new Set(tops).size).toBe(1);
    expect(why.getBoundingClientRect().bottom).toBeLessThanOrEqual(tops[0] + 1);
    expect(why.getBoundingClientRect().width).toBeGreaterThan(300);
  });

  /** Knöpfe und Grund von oben nach unten, im Rahmen mit echter Handybreite gemessen. */
  function stacked(width: number) {
    return inFrame(document.querySelector<HTMLElement>('.cdk-overlay-container .cdk-overlay-pane')!, width, root => {
      const bar = root.querySelector<HTMLElement>('mat-dialog-actions')!, css = getComputedStyle(bar);
      const inner = bar.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      return Array.from(bar.querySelectorAll<HTMLElement>('button, .why')).map(b => ({ text: b.textContent!.trim(), r: b.getBoundingClientRect() }))
        .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
        .map(b => ({ text: b.text, top: Math.round(b.r.top), bottom: Math.round(b.r.bottom), full: Math.abs(b.r.width - inner) < 1 }));
    });
  }

  it('390 px, drei Knöpfe: untereinander in voller Breite, der Hauptknopf oben, „Später“ unten (d15)', async () => {
    await open(WrappingButtonsHostComponent, { width: '560px' });
    const all = stacked(390);
    expect(all.map(b => b.text)).toEqual(['Um 6 Tage verlängern', 'Zyklus abschließen', 'Später']);
    expect(all.every(b => b.full)).withContext(JSON.stringify(all)).toBeTrue();
    for (const i of [1, 2]) expect(all[i].top - all[i - 1].bottom).toBeGreaterThanOrEqual(8);
    expect(new Set(stacked(600).map(b => b.top)).size).withContext('über 480 px in einer Zeile').toBe(1);
  });

  it('genau 480 px (Boox mit UI-Größe 200 %): untereinander wie am Handy; ab 481 px nicht', async () => {
    await open(WrappingButtonsHostComponent, { width: '560px' });
    const boox = stacked(480);
    expect(boox.map(b => b.text)).toEqual(['Um 6 Tage verlängern', 'Zyklus abschließen', 'Später']);
    expect(boox.every(b => b.full)).withContext(JSON.stringify(boox)).toBeTrue();
    expect(stacked(481).some(b => b.full)).toBeFalse();
  });

  it('390 px: der gefüllte Knopf steht auch oben, wenn er im HTML nicht der letzte ist; der Grund darüber (d15)', async () => {
    await open(MainInTheMiddleHostComponent, { width: '440px' });
    expect(stacked(390).map(b => b.text)).toEqual(['Erst einen Namen eingeben.', 'Speichern', 'Schließen', 'Löschen']);
  });

  it('390 px, zwei Knöpfe: nebeneinander wie bisher (d15)', async () => {
    await open(WhyDialogHostComponent, { width: '480px' });
    const [reason, cancel, main] = stacked(390);
    expect([cancel.text, main.text.includes('Anlegen')]).toEqual(['Abbrechen', true]);
    expect(main.top).toBe(cancel.top);
    expect(reason.bottom).toBeLessThanOrEqual(cancel.top + 1);
    expect(cancel.full || main.full).toBeFalse();
  });

  it('umgebrochene Knöpfe kleben nicht aneinander: mindestens 8 px zwischen den Zeilen (440 px, d14)', async () => {
    await open(WrappingButtonsHostComponent, { width: '440px' });
    const rect = (sel: string) => (document.querySelector(`.cdk-overlay-container ${sel}`) as HTMLElement).getBoundingClientRect();
    expect(rect('.main').top).withContext('Voraussetzung: der Hauptknopf steht in Zeile 2').toBeGreaterThan(rect('.side').top);
    expect(rect('.main').top - rect('.side').bottom).toBeGreaterThanOrEqual(8);
  });
});
