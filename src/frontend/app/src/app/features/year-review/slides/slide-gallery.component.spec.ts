import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { SlideGalleryComponent } from './slide-gallery.component';
import { Slide } from './slides';

const slides = (mark = 'a') => ['title', 'time'].map(id => ({
  id, title: id, svg: (f: string) => `<svg xmlns="http://www.w3.org/2000/svg"><text>${mark} ${id} ${f}</text></svg>`,
}) as unknown as Slide);

/** Ein Lauf, den der Test selbst zu Ende bringt. */
interface Run { svgs: readonly string[]; format: string; signal: AbortSignal; progress: (n: number) => void; resolve: (b: Blob) => void; reject: (e: unknown) => void }

describe('Jahresrückblick: GIF in der Galerie', () => {
  let runs: Run[], shared: File[], saved: string[], shareError: string | null;
  const snack = { info: jasmine.createSpy('info'), warn: jasmine.createSpy('warn') };
  const blob = () => new Blob(['gif'], { type: 'image/gif' });

  async function mount(gif = true): Promise<ComponentFixture<SlideGalleryComponent>> {
    runs = []; shared = []; saved = []; shareError = null;
    snack.info.calls.reset(); snack.warn.calls.reset();
    const stub = (name: string, value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true });
    stub('canShare', (d: ShareData) => gif || d.files![0].type !== 'image/gif');
    stub('share', async (d: ShareData) => { if (shareError) throw new DOMException('x', shareError); shared.push(d.files![0]); });
    spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) { saved.push(this.download); });
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: SnackbarService, useValue: snack }] });
    const f = TestBed.createComponent(SlideGalleryComponent);
    (f.componentInstance as unknown as { makeGif: unknown }).makeGif = (svgs: readonly string[], format: string, signal: AbortSignal, progress: Run['progress']) =>
      new Promise<Blob>((resolve, reject) => runs.push({ svgs, format, signal, progress, resolve, reject }));
    f.componentRef.setInput('slides', slides());
    f.componentRef.setInput('year', 2026);
    f.autoDetectChanges();
    await f.whenStable();
    return f;
  }
  const button = (f: ComponentFixture<unknown>, cls: string) => f.nativeElement.querySelector('.' + cls) as HTMLButtonElement;
  // Nicht whenStable: nach dem Speichern wartet das auf die Freigabe der Blob-Adresse (10 s).
  const settle = async (f: ComponentFixture<unknown>) => { await new Promise(r => setTimeout(r, 20)); f.detectChanges(); };
  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>)['canShare'];
    delete (navigator as unknown as Record<string, unknown>)['share'];
  });

  it('rechnet erst auf Antippen, zeigt den Fortschritt und teilt; das zweite Antippen teilt sofort', async () => {
    const f = await mount();
    expect(runs.length).toBe(0);
    button(f, 'share-gif').click();
    await settle(f);
    expect(runs[0].svgs).toEqual(slides().map(s => s.svg('story')));
    expect(button(f, 'share-gif').disabled && button(f, 'save-gif').disabled).toBeTrue();
    runs[0].progress(1);
    await settle(f);
    expect(f.nativeElement.querySelector('mat-progress-bar').getAttribute('aria-valuenow')).toBe('50');
    runs[0].resolve(blob());
    await settle(f);
    expect(shared.map(s => [s.name, s.type])).toEqual([['year-2026-story.gif', 'image/gif']]);
    expect(f.nativeElement.querySelector('mat-progress-bar')).toBeNull();
    button(f, 'share-gif').click();
    button(f, 'save-gif').click();
    await settle(f);
    expect(runs.length).toBe(1);
    expect(shared.length).toBe(2);
    expect(saved).toEqual(['year-2026-story.gif']);
  });

  it('kann das Gerät keine GIF-Dateien teilen, bleibt Speichern; Bilder lassen sich weiter teilen', async () => {
    const f = await mount(false);
    expect(button(f, 'share-gif')).toBeNull();
    expect(button(f, 'save-gif')).not.toBeNull();
    expect(f.nativeElement.querySelectorAll('figure button.mdc-button--unelevated').length).toBe(2);
  });

  it('Antippen abgelaufen: bittet um ein zweites, dann ohne neues Rechnen', async () => {
    const f = await mount();
    shareError = 'NotAllowedError';
    button(f, 'share-gif').click();
    runs[0].resolve(blob());
    await settle(f);
    expect(snack.info).toHaveBeenCalledOnceWith('yearReview.images.gif.tapAgain');
    shareError = null;
    button(f, 'share-gif').click();
    await settle(f);
    expect([runs.length, shared.length]).toEqual([1, 1]);
  });

  it('anderes Format oder andere Folien während des Rechnens: abgebrochen, nichts geteilt, nichts gemerkt, keine Meldung', async () => {
    const f = await mount();
    const change = [() => f.componentInstance.format.set('post'), () => f.componentRef.setInput('slides', slides('b'))];
    for (const [i, go] of change.entries()) {
      button(f, 'share-gif').click();
      go();
      // Noch vor dem Neuzeichnen fertig: auch dann veraltet.
      if (i) runs[i].resolve(blob());
      await settle(f);
      expect(runs[i].signal.aborted).withContext('Lauf ' + i).toBeTrue();
      expect(button(f, 'share-gif').disabled).toBeFalse();
      runs[i].resolve(blob());
      await settle(f);
    }
    expect(shared).toEqual([]);
    button(f, 'share-gif').click();
    expect([runs.length, runs[2].format]).toEqual([3, 'post']);
    expect(runs[2].svgs[0]).toContain('b title post');
    expect(snack.warn).not.toHaveBeenCalled();
  });

  it('ein alter Lauf stört den neuen nicht', async () => {
    const f = await mount();
    button(f, 'share-gif').click();
    f.componentInstance.format.set('post');
    await settle(f);
    button(f, 'share-gif').click();
    runs[0].progress(2);
    runs[0].reject(new Error('abgebrochen'));
    await settle(f);
    expect(f.componentInstance.gifDone()).toBe(0);
    expect(snack.warn).not.toHaveBeenCalled();
    runs[1].resolve(blob());
    await settle(f);
    expect(shared.map(s => s.name)).toEqual(['year-2026-post.gif']);
  });

  it('gleiche Folien neu geladen: der Lauf geht weiter und das Ergebnis gilt', async () => {
    const f = await mount();
    button(f, 'share-gif').click();
    f.componentRef.setInput('slides', slides());
    await settle(f);
    expect(runs[0].signal.aborted).toBeFalse();
    runs[0].resolve(blob());
    await settle(f);
    expect(shared.length).toBe(1);
  });

  it('Fehler: bestehende Meldung, danach geht es erneut; Seite verlassen bricht ab', async () => {
    const f = await mount();
    button(f, 'save-gif').click();
    runs[0].reject(new Error('x'));
    await settle(f);
    expect(snack.warn).toHaveBeenCalledOnceWith('yearReview.images.failed');
    expect(saved).toEqual([]);
    button(f, 'save-gif').click();
    expect(runs.length).toBe(2);
    f.destroy();
    expect(runs[1].signal.aborted).toBeTrue();
  });
});
