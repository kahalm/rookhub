import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BoardTapComponent } from './board-tap.component';
import { of } from 'rxjs';
import { ConfirmService } from '../confirm-dialog/confirm-dialog.component';
import { MoveNavComponent } from './move-nav.component';

@Component({
  standalone: true,
  imports: [MoveNavComponent, BoardTapComponent],
  template: `
    <div class="row" style="display: flex">
      <app-move-nav [atStart]="start()" [atEnd]="end()" (first)="log.push('first')" (previous)="log.push('previous')"
                    (next)="log.push('next')" (last)="log.push('last')"><i>3 von 9</i></app-move-nav>
      <b>eigener Knopf</b>
    </div>
    <div class="wrap" style="position: relative; width: 300px; padding-top: 40px">
      <div class="board" style="height: 300px"></div>
      <app-board-tap [always]="true" (previous)="log.push('tap-previous')" (next)="log.push('tap-next')" />
    </div>`,
})
class HostComponent { readonly start = signal(false); readonly end = signal(false); readonly log: string[] = []; }

describe('Zugleiste und Tippzonen', () => {
  function create() {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideNoopAnimations(), provideTranslateService()] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, host: fixture.componentInstance, buttons: () => [...el.querySelectorAll<HTMLButtonElement>('button')] };
  }

  it('vier Knöpfe mit Namen in fester Reihenfolge, jeder meldet seinen Schritt', () => {
    const { host, buttons } = create();
    expect(buttons().map(b => b.querySelector('mat-icon')!.textContent!.trim())).toEqual(['first_page', 'chevron_left', 'chevron_right', 'last_page']);
    expect(buttons().map(b => b.getAttribute('aria-label')))
      .toEqual(['first', 'previous', 'next', 'last'].map(k => 'pgnViewer.nav.' + k));
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));
    buttons().forEach(b => b.click());
    expect(host.log).toEqual(['first', 'previous', 'next', 'last']);
    expect(ask.calls.allArgs().map(a => a[0])).toEqual(['pgnViewer.nav.firstConfirm', 'pgnViewer.nav.lastConfirm']);
  });

  it('Anfang und Ende fragen nach: ohne Ja kein Sprung, einen Zug weiter ohne Frage (1.243.4)', async () => {
    const { fixture, host, buttons } = create();
    const answer = async (pick: number): Promise<void> => {
      await fixture.whenStable();
      const dialog = document.querySelector('app-confirm-dialog')!;
      expect(dialog.textContent).toContain('Confirm');
      dialog.querySelectorAll('button')[pick].click();
      await fixture.whenStable();
    };
    buttons()[0].click();
    expect(host.log).toEqual([]);
    await answer(0);
    expect(host.log).toEqual([]);
    buttons()[3].click();
    await answer(1);
    expect(host.log).toEqual(['last']);
    buttons()[1].click();
    expect(host.log).toEqual(['last', 'previous']);
  });

  it('am Anfang und am Ende sind die Knöpfe gesperrt, die nirgends hinführen', () => {
    const { fixture, host, buttons } = create();
    host.start.set(true); fixture.detectChanges();
    expect(buttons().map(b => b.disabled)).toEqual([true, true, false, false]);
    host.start.set(false); host.end.set(true); fixture.detectChanges();
    expect(buttons().map(b => b.disabled)).toEqual([false, false, true, true]);
  });

  it('liegt ohne Hülle in der Zeile der Seite, eigener Inhalt steht in der Mitte; Tippziele mindestens 44 px', () => {
    const { el, buttons } = create();
    const left = (n: Element) => n.getBoundingClientRect().left;
    const [first, back, forward, last] = buttons();
    const order = [first, back, el.querySelector('i')!, forward, last, el.querySelector('b')!].map(left);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const b of buttons()) expect(b.offsetWidth).toBeGreaterThanOrEqual(44);
  });

  it('die Tippzonen decken nur das Brett, nicht die Zeile darüber', () => {
    const { el, host } = create();
    const board = el.querySelector('.board')!.getBoundingClientRect();
    const zones = [...el.querySelectorAll<HTMLElement>('.board-tap')];
    for (const z of zones) {
      expect(Math.abs(z.getBoundingClientRect().top - board.top)).toBeLessThan(1);
      expect(Math.abs(z.getBoundingClientRect().bottom - board.bottom)).toBeLessThan(1);
    }
    zones.forEach(z => z.click());
    expect(host.log).toEqual(['tap-previous', 'tap-next']);
  });
});
