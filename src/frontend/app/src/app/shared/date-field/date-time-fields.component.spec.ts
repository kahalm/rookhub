import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { DateTimeFieldsComponent, splitLocalDateTime } from './date-time-fields.component';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DateTimeFieldsComponent],
  template: `<app-date-time-fields [(value)]="value" dateLabel="Freigabe" timeLabel="Uhrzeit" [required]="true"
                                   [hint]="hint()" />`,
})
class HostComponent { value = signal(''); hint = signal(''); }

/** d8-rk-ausgabe-datetime-us-format (DESIGN 5.13): Datum + Uhrzeit in der App-Sprache statt datetime-local. */
describe('DateTimeFieldsComponent', () => {
  function make(value = '') {
    TestBed.configureTestingModule({ providers: [provideNoopAnimations()] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.value.set(value);
    fixture.detectChanges();
    const cmp = fixture.debugElement.children[0].componentInstance as DateTimeFieldsComponent;
    return { fixture, host: fixture.componentInstance, cmp, el: fixture.nativeElement as HTMLElement };
  }
  afterEach(() => TestBed.resetTestingModule());

  it('zerlegt „YYYY-MM-DDTHH:mm“ und verwirft Unsinn', () => {
    expect(splitLocalDateTime('2026-09-14T18:00')).toEqual(['2026-09-14', '18:00']);
    expect(splitLocalDateTime('kaputt')).toEqual(['', '']);
    expect(splitLocalDateTime(null)).toEqual(['', '']);
  });

  it('zwei Outline-Felder (Datum mit Datepicker, Uhrzeit mit Timepicker), kein natives datetime-local, Pflicht-Sternchen', () => {
    const { el } = make('2026-09-14T18:00');
    const fields = el.querySelectorAll('mat-form-field');
    expect(fields.length).toBe(2);
    fields.forEach(f => expect(f.classList).toContain('mat-form-field-appearance-outline'));
    expect(el.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(el.querySelector('mat-datepicker-toggle')).not.toBeNull();
    expect(el.querySelector('mat-timepicker-toggle')).not.toBeNull();
    expect(el.querySelectorAll('.mat-mdc-form-field-required-marker').length).toBe(2);
    expect(Array.from(el.querySelectorAll('mat-label'), l => l.textContent!.trim())).toEqual(['Freigabe', 'Uhrzeit']);
  });

  it('füllt aus dem Wert vor und meldet Datum + Uhrzeit wieder als „YYYY-MM-DDTHH:mm“', () => {
    const { cmp, host } = make('2026-09-14T18:00');
    expect(cmp.dateValue!.getDate()).toBe(14);
    expect(cmp.timeValue!.getHours()).toBe(18);
    cmp.onTime(new Date(2000, 0, 1, 9, 15));
    expect(host.value()).toBe('2026-09-14T09:15');
    cmp.onDate(new Date(2026, 9, 3));
    expect(host.value()).toBe('2026-10-03T09:15');
  });

  it('nur ein Datum gewählt: Uhrzeit 00:00 steht sichtbar da; Datum geleert → leerer Wert', () => {
    const { cmp, host } = make('');
    cmp.onDate(new Date(2026, 9, 3));
    expect(host.value()).toBe('2026-10-03T00:00');
    expect(cmp.timeValue!.getHours()).toBe(0);
    cmp.onDate(null);
    expect(host.value()).toBe('');
  });

  it('d9: Hinweis nur auf Wunsch und dem Datumsfeld zugeordnet; das Datum bekommt den Platz, die Uhrzeit bleibt schmal', () => {
    const { fixture, host: h, el } = make('');
    const described = () => el.querySelector('.dtf-date input')!.getAttribute('aria-describedby');
    expect(el.querySelector('.dtf-hint')).toBeNull();
    expect(described()).toBeNull();
    h.hint.set('Optional');
    fixture.detectChanges();
    const hint = el.querySelector('.dtf-hint')!;
    expect(hint.textContent!.trim()).toBe('Optional');
    expect(described()).toBe(hint.id);
    const host = el.querySelector('app-date-time-fields') as HTMLElement;
    host.style.width = '400px';
    document.body.appendChild(el);
    const date = el.querySelector('.dtf-date')!.getBoundingClientRect().width;
    const time = el.querySelector('.dtf-time')!.getBoundingClientRect().width;
    el.remove();
    expect(time).toBeLessThanOrEqual(120);
    expect(date).toBeGreaterThan(2 * time);
  });

  it('UI-Sweep 2026-11-10 (d10-rk-datumzeit-uhrzeit-gestreckt): mit Hinweis bleibt die Uhrzeit so hoch wie ohne, nicht gestreckt', () => {
    const { fixture, host: h, el } = make('');
    (el.querySelector('app-date-time-fields') as HTMLElement).style.width = '600px';
    document.body.appendChild(el);
    const plain = el.querySelector('.dtf-time')!.getBoundingClientRect().height;
    h.hint.set('Optional');
    fixture.detectChanges();
    const date = el.querySelector('.dtf-date')!.getBoundingClientRect();
    const time = el.querySelector('.dtf-time')!.getBoundingClientRect();
    el.remove();
    expect(time.height).toBeCloseTo(plain, 0);
    expect(date.height).toBeCloseTo(time.height, 0);
    expect(time.top).toBeCloseTo(date.top, 0);           // beide fluchten oben
  });

  it('d16: am Handy (310 px) gleich breit untereinander, der Hinweis unter beiden; bei 600 px eine Zeile', () => {
    const { fixture, host: h, el } = make('');
    h.hint.set('Optional');
    fixture.detectChanges();
    document.body.appendChild(el);
    const measure = (width: number) => {
      (el.querySelector('app-date-time-fields') as HTMLElement).style.width = width + 'px';
      return ['.dtf-date', '.dtf-time', '.dtf-hint'].map(s => el.querySelector(s)!.getBoundingClientRect());
    };
    const [date, time, hint] = measure(310), [wideDate, wideTime, wideHint] = measure(600);
    el.remove();
    expect([date.width, time.width]).toEqual([310, 310]);
    expect(time.top).toBe(date.bottom + 8);
    expect(hint.top).toBeGreaterThanOrEqual(time.bottom);
    expect(wideTime.top).toBe(wideDate.top);
    expect(wideHint.top).toBeGreaterThanOrEqual(wideDate.bottom);
    expect(wideHint.left).toBe(wideDate.left);
  });
});
