import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ScrollEndDirective } from './scroll-end.directive';

@Component({
  imports: [ScrollEndDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div [attr.dir]="dir()"><div class="box" appScrollEnd style="display: flex; overflow-x: auto; width: 100px">
    <div style="flex: none; width: 400px; height: 10px"></div></div></div>`,
})
class HostComponent { readonly dir = input('ltr'); }

describe('ScrollEndDirective', () => {
  for (const [dir, left] of [['ltr', 300], ['rtl', -300]] as const) {
    it(`steht am Ende (${dir})`, async () => {
      const f = TestBed.createComponent(HostComponent);
      f.componentRef.setInput('dir', dir);
      f.detectChanges();
      await new Promise(r => requestAnimationFrame(() => r(null)));
      expect(f.nativeElement.querySelector('.box').scrollLeft).toBe(left);
    });
  }
});
