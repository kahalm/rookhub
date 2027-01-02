import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { BoardGripComponent } from './board-grip.component';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush, imports: [BoardGripComponent],
  template: `<div style="display:flex;height:100px"><div #board [style.width.px]="width()"></div>@if (boards() === 2) {<div [style.width.px]="width()"></div>}
    <app-board-grip [board]="board" [boards]="boards()" (sizing)="width.set($event)" (sized)="done($event)" /></div>`,
})
class HostComponent {
  readonly width = signal(400);
  readonly boards = signal(1);
  readonly sized: (number | null)[] = [];
  done(px: number | null): void { this.sized.push(px); if (px !== null) this.width.set(px); }
}

describe('BoardGripComponent', () => {
  let f: ComponentFixture<HostComponent>;
  const grip = () => f.nativeElement.querySelector('.grip') as HTMLElement;
  const middle = () => { const r = grip().getBoundingClientRect(); return r.left + r.width / 2; };
  const pointer = (type: string, clientX: number) => { grip().dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1 })); f.detectChanges(); };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideTranslateService()] });
    f = TestBed.createComponent(HostComponent);
    f.detectChanges();
  });

  it('der Griff folgt dem Zeiger, gemerkt wird erst beim Loslassen; ein Klick allein ändert nichts', () => {
    const x = middle();
    pointer('pointerdown', x); pointer('pointerup', x);
    expect(f.componentInstance.sized).toEqual([]);
    pointer('pointerdown', x); pointer('pointermove', x - 60);
    expect(f.componentInstance.width()).toBe(340);
    expect(f.componentInstance.sized).toEqual([]);
    pointer('pointermove', x - 100); pointer('pointerup', x - 100);
    expect(f.componentInstance.sized).toEqual([300]);
  });

  it('bei zwei Brettern teilt sich der Weg auf beide auf', () => {
    f.componentInstance.boards.set(2);
    f.detectChanges();
    const x = middle();
    pointer('pointerdown', x); pointer('pointermove', x - 100); pointer('pointerup', x - 100);
    expect(f.componentInstance.sized).toEqual([350]);
  });

  it('←/→ ändern die Breite und blättern nicht in der Partie; Doppelklick = Vorgabe', () => {
    const outside = jasmine.createSpy('keydown');
    window.addEventListener('keydown', outside);
    grip().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    window.removeEventListener('keydown', outside);
    expect(outside).not.toHaveBeenCalled();
    grip().dispatchEvent(new MouseEvent('dblclick'));
    expect(f.componentInstance.sized).toEqual([384, null]);
  });
});
