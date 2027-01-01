import { inFrame } from './phone-frame';

describe('inFrame', () => {
  it('misst einen Dialog in voller Größe, auch wenn er gerade erst auffährt (scale 0,8)', () => {
    const el = document.createElement('div');
    el.innerHTML = '<div class="mat-mdc-dialog-surface" style="width: 100px; height: 50px; min-width: 0; transform: scale(0.8)"></div>';
    document.body.appendChild(el);
    try {
      const width = inFrame(el, 480, root => root.querySelector('.mat-mdc-dialog-surface')!.getBoundingClientRect().width);
      expect(width).toBe(100);
    } finally { el.remove(); }
  });
});
