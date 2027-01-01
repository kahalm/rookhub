import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { inFrame } from './phone-frame';

@Component({ standalone: true, imports: [MatDialogModule], template: '<mat-dialog-content><div style="height: 120px">Inhalt</div></mat-dialog-content>' })
class ProbeDialogComponent {}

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

/**
 * Ein eben geöffneter Dialog bekommt seine Endklasse erst im nächsten Bild. Die Kopie im Messrahmen muss ihn trotzdem in
 * voller Größe zeigen, sonst hängt jedes Dialog-Maß davon ab, wie schnell der Rechner gerade ist.
 */
describe('inFrame: Dialog in der Kopie', () => {
  it('ein Dialog ohne „mdc-dialog--open“ steht in der Kopie trotzdem in voller Größe', async () => {
    const ref = TestBed.inject(MatDialog).open(ProbeDialogComponent, { width: '300px' });
    const live = TestBed.inject(OverlayContainer).getContainerElement();
    const container = live.querySelector('.mat-mdc-dialog-container')!;
    // Den Zustand vor dem ersten Bild herstellen, unabhängig davon, ob es schon kam.
    container.classList.remove('mdc-dialog--open', 'mdc-dialog--opening');
    try {
      inFrame(live, 480, root => {
        const copy = root.querySelector('.mat-mdc-dialog-container')!;
        expect(copy.classList).toContain('mdc-dialog--open');
        expect(copy.classList).not.toContain('mdc-dialog--opening');
        const inner = root.querySelector<HTMLElement>('.mat-mdc-dialog-inner-container')!;
        expect(getComputedStyle(inner).transform).withContext('kein Maßstab 0,8').toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
        expect(root.querySelector('.mat-mdc-dialog-surface')!.getBoundingClientRect().width).toBeCloseTo(300, 0);
      }, 640);
      expect(container.classList).withContext('das Original bleibt unberührt').not.toContain('mdc-dialog--open');
    } finally {
      ref.close();
      await new Promise(r => setTimeout(r));
    }
  });

  it('ohne die Korrektur wäre er ein Fünftel kleiner (Gegenprobe am Original)', async () => {
    const ref = TestBed.inject(MatDialog).open(ProbeDialogComponent, { width: '300px' });
    const container = TestBed.inject(OverlayContainer).getContainerElement().querySelector('.mat-mdc-dialog-container')!;
    container.classList.remove('mdc-dialog--open', 'mdc-dialog--opening');
    try {
      expect(container.querySelector('.mat-mdc-dialog-surface')!.getBoundingClientRect().width).toBeCloseTo(240, 0);
    } finally {
      ref.close();
      await new Promise(r => setTimeout(r));
    }
  });
});
