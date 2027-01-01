import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { CalcEditionDialogComponent, CalcEditionDialogData, CalcEditionDialogResult } from './calc-edition-dialog.component';
import { CalcEdition } from './calc-editions.service';

const EDITION: CalcEdition = {
  id: 4, bookId: 12, chapter: 'KW 7', videoUrl: 'https://youtu.be/abc',
  publishAt: '2026-09-07T16:30:00.000Z', testerPreviewAt: '2026-09-05T08:00:00.000Z', released: false,
};

async function open(data: CalcEditionDialogData) {
  const closed: (CalcEditionDialogResult | undefined)[] = [];
  await TestBed.configureTestingModule({
    imports: [CalcEditionDialogComponent],
    providers: [
      provideNoopAnimations(),
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: MAT_DIALOG_DATA, useValue: data },
      { provide: MatDialogRef, useValue: { close: (v?: CalcEditionDialogResult) => closed.push(v) } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(CalcEditionDialogComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const button = (label: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('mat-dialog-actions button'))
    .find(b => b.textContent!.includes(label)) ?? null;
  return { fixture, c: fixture.componentInstance, closed, el, button };
}

describe('CalcEditionDialogComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('neue Ausgabe: ohne Löschen, Speichern erst mit Veröffentlichungszeit', async () => {
    const { fixture, c, el, button, closed } = await open({ chapter: 'KW 8' });

    expect(el.querySelector('h2')!.textContent).toContain('calc.series.newEdition');
    // d14: die lange Adresse passte am Handy nicht ins Feld
    expect(el.querySelector('input')!.placeholder).toBe('https://youtu.be/…');
    expect(button('common.delete')).toBeNull();
    expect(button('common.save')!.disabled).toBeTrue();

    c.publishLocal = '2026-09-14T18:00';
    c.videoUrl = '   ';
    fixture.detectChanges();
    expect(button('common.save')!.disabled).toBeFalse();
    button('common.save')!.click();

    // Die Eingabe ist LOKALE Zeit, gesendet wird UTC; ein nur aus Leerzeichen bestehender Link ist keiner.
    expect(closed).toEqual([{ save: {
      chapter: 'KW 8',
      videoUrl: null,
      publishAt: new Date('2026-09-14T18:00').toISOString(),
      testerPreviewAt: null,
    } }]);
  });

  // d7-rk-ausgabe-speichern-ohne-grund: gesperrtes „Speichern“ nennt den Grund, das Feld ist als Pflicht markiert.
  it('d7: ohne Freigabe-Zeitpunkt steht der Grund neben „Speichern“, das Feld trägt das Pflicht-Sternchen', async () => {
    const { fixture, c, el } = await open({ chapter: 'KW 8' });
    const why = el.querySelector('mat-dialog-actions .why');
    expect(why?.textContent).toContain('calc.series.publishRequired');
    const publish = el.querySelectorAll('mat-form-field')[1];
    expect(publish.querySelector('input')!.required).toBeTrue();
    expect(publish.querySelector('.mat-mdc-form-field-required-marker')).not.toBeNull();

    c.publishLocal = '2026-09-14T18:00';
    fixture.detectChanges();
    expect(el.querySelector('mat-dialog-actions .why')).toBeNull();
  });

  // d8-rk-ausgabe-datetime-us-format: Datum + Uhrzeit in der App-Sprache statt datetime-local (DESIGN 5.13).
  it('d8: Freigabe und Tester-Vorschau als Datum-+-Uhrzeit-Paar, kein natives datetime-local', async () => {
    const { fixture, c, el } = await open({ chapter: EDITION.chapter, edition: EDITION });
    expect(el.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(el.querySelectorAll('app-date-time-fields').length).toBe(2);
    expect(el.querySelectorAll('mat-datepicker-toggle').length).toBe(2);
    expect(el.querySelectorAll('mat-timepicker-toggle').length).toBe(2);
    // Der vorhandene Zeitpunkt steht in den Feldern (Datum + Uhrzeit aus der Lokalzeit).
    const [d, t] = c.publishLocal.split('T');
    fixture.detectChanges();
    const inputs = el.querySelectorAll<HTMLInputElement>('app-date-time-fields input');
    expect(inputs[0].value).not.toBe('');
    expect(inputs[1].value.replace(/\s/g, '')).toContain(t.slice(3));   // Minuten
    expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('d9: „optional“ steht als Hinweis unter der Tester-Vorschau, nicht im Label; die Freigabe hat keinen', async () => {
    const { el } = await open({ chapter: 'KW 8' });
    const [publish, tester] = Array.from(el.querySelectorAll('app-date-time-fields'));
    expect(publish.querySelector('.dtf-hint')).toBeNull();
    expect(tester.querySelector('.dtf-hint')!.textContent!.trim()).toBe('common.optional');
    expect(tester.querySelector('mat-label')!.textContent!.trim()).toBe('calc.series.testerPreviewAt');
  });

  it('d8: ohne Löschen kein Abstandhalter vor dem Grund (sonst schob er den Grund nach rechts)', async () => {
    const { el } = await open({ chapter: 'KW 8' });
    expect(el.querySelector('mat-dialog-actions .spacer')).toBeNull();
  });

  it('bestehende Ausgabe: füllt die Felder vor, und unverändert gespeichert kommen dieselben Zeitpunkte zurück', async () => {
    const { c, el, button, closed } = await open({ chapter: EDITION.chapter, edition: EDITION });

    expect(el.querySelector('h2')!.textContent).toContain('calc.series.editEdition');
    expect(c.videoUrl).toBe('https://youtu.be/abc');
    expect(c.publishLocal).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    // Hin- und Rückweg über die lokale Zeitzone darf keinen Zeitpunkt verschieben.
    button('common.save')!.click();

    expect(closed).toEqual([{ save: {
      chapter: 'KW 7',
      videoUrl: 'https://youtu.be/abc',
      publishAt: EDITION.publishAt,
      testerPreviewAt: EDITION.testerPreviewAt!,
    } }]);
  });

  it('Löschen schließt mit dem Löschauftrag, Abbrechen ohne Wert', async () => {
    const first = await open({ chapter: EDITION.chapter, edition: EDITION });
    first.button('common.delete')!.click();
    expect(first.closed).toEqual([{ delete: true }]);
    TestBed.resetTestingModule();

    const second = await open({ chapter: EDITION.chapter, edition: EDITION });
    second.button('common.cancel')!.click();
    expect(second.closed).toEqual([undefined]);
  });

  it('speichert nichts, wenn die Veröffentlichungszeit keine gültige Zeit ist', async () => {
    const { c, closed } = await open({ chapter: 'KW 8', edition: { ...EDITION, publishAt: 'kaputt', testerPreviewAt: null } });

    expect(c.publishLocal).toBe('');
    c.publishLocal = 'kein Datum';
    c.onSave();

    expect(closed).toEqual([]);
  });

  it('UI-Sweep 2026-11-10 (d10-rk-ausgabe-tester-begriff-uneinheitlich): ein Begriff „Tester-Vorschau“ in Feld, Hinweis und Verteiler', async () => {
    // Wortstamm des Feldnamens je Sprache (Beugung zugelassen: hr „pregleda“, hu „előnézettől“)
    const stems: Record<string, string> = { de: 'tester-vorschau', en: 'tester preview', hr: 'pregled', hu: 'tesztelői előnézet' };
    for (const [lang, stem] of Object.entries(stems)) {
      const res = await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`));
      const series = (await res.json()).calc.series as Record<string, string>;
      for (const k of ['testerPreviewAt', 'hint', 'membersHelp', 'testerHint']) {
        expect(series[k].toLocaleLowerCase()).withContext(`${lang}.${k}`).toContain(stem);
      }
    }
    const res = await fetch('/i18n/de.json').then(r => r.ok ? r : fetch('/base/i18n/de.json'));
    const text = await res.text();
    expect(text).not.toContain('Tester-Zeitpunkt');
    expect(text).not.toContain('Tester-Vorschau-Zeitpunkt');
  });
});
