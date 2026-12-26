import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { HeightHandleComponent, INFO_HEIGHT_COMMENT_KEY, INFO_HEIGHT_ENGINE_KEY } from './height-handle.component';

@Component({
  standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [HeightHandleComponent],
  template: `<div #box style="display:flex;flex-direction:column;gap:12px"><p style="margin:0;height:100px"></p><p style="margin:0;height:88px"></p></div>
    @if (shown()) { <app-height-handle [box]="box" [withEngine]="engine()" /> }`,
})
class HostComponent { readonly shown = signal(true); readonly engine = signal(false); }

describe('HeightHandleComponent', () => {
  let f: ComponentFixture<HostComponent>;
  const box = () => f.nativeElement.querySelector('div') as HTMLElement;
  const grip = () => f.nativeElement.querySelector('.grip') as HTMLElement;
  const height = () => box().style.getPropertyValue('--info-height');
  const press = (key: string) => { const e = new KeyboardEvent('keydown', { key, cancelable: true }); grip().dispatchEvent(e); f.detectChanges(); return e; };
  const pointer = (type: string, clientY: number) => { grip().dispatchEvent(new PointerEvent(type, { clientY, pointerId: 1 })); f.detectChanges(); };
  const clear = () => [INFO_HEIGHT_COMMENT_KEY, INFO_HEIGHT_ENGINE_KEY].forEach(k => localStorage.removeItem(k));

  beforeEach(() => {
    clear();
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideTranslateService()] });
    f = TestBed.createComponent(HostComponent);
    f.detectChanges();
  });
  afterEach(clear);

  it('ohne eigene Höhe bleibt die Vorgabe der Seite', () => {
    expect(box().classList).not.toContain('sized');
    pointer('pointerdown', 300); pointer('pointerup', 300);
    expect(box().classList).withContext('nur angeklickt').not.toContain('sized');
  });

  it('Ziehen geht von der sichtbaren Höhe aus, hat ein Mindestmaß und wird beim Loslassen gemerkt', () => {
    pointer('pointerdown', 300); pointer('pointermove', 260);
    expect(height()).toBe('160px');
    expect(box().classList).toContain('sized');
    pointer('pointermove', 0);
    expect(height()).toBe('72px');
    pointer('pointermove', 330); pointer('pointerup', 330);
    expect(localStorage.getItem(INFO_HEIGHT_COMMENT_KEY)).toBe('230');
    pointer('pointermove', 100);
    expect(height()).withContext('nach dem Loslassen').toBe('230px');
  });

  it('Pfeiltasten ändern die Höhe, andere Tasten bleiben dem Brett, Doppelklick stellt die Vorgabe her', () => {
    expect(press('ArrowUp').defaultPrevented).toBeTrue();
    expect(height()).toBe('176px');
    expect(press('ArrowLeft').defaultPrevented).toBeFalse();
    grip().dispatchEvent(new MouseEvent('dblclick')); f.detectChanges();
    expect(box().classList).not.toContain('sized');
    expect(localStorage.getItem(INFO_HEIGHT_COMMENT_KEY)).toBe('');
  });

  it('merkt sich die Höhe mit Engine getrennt und nimmt sie zurück, wenn der Griff verschwindet', () => {
    localStorage.setItem(INFO_HEIGHT_ENGINE_KEY, '250');
    f.componentInstance.engine.set(true); f.detectChanges();
    expect(height()).toBe('250px');
    f.componentInstance.engine.set(false); f.detectChanges();
    expect(box().classList).not.toContain('sized');
    f.componentInstance.engine.set(true); f.detectChanges();
    f.componentInstance.shown.set(false); f.detectChanges();
    expect(box().classList).not.toContain('sized');
  });
});
