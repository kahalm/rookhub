import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { BoardHomography, Corners, cropPlan } from '../../../shared/chess/board-homography';
import { BoardPhotoButtonComponent } from './board-photo-button.component';
import { BoardPhotoCornersComponent } from './board-photo-corners.component';
import { BoardPhotoDialogComponent } from './board-photo-dialog.component';
import { WorkPhoto, a1IsLight, cutOut, grayOf, openPhoto, orderOnPhoto } from './board-photo-image';
import { BoardSearchService } from './board-search.service';
import { ZoomPaneComponent } from './zoom-pane.component';

/** Ein gezeichnetes Brett, a1 (dunkel) unten links bei 100/500, Felder 50 px; außerhalb knallrot. */
const CORNERS: Corners = [{ x: 100, y: 500 }, { x: 100, y: 100 }, { x: 500, y: 100 }, { x: 500, y: 500 }];
function drawn(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1000; c.height = 800;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f00';
  g.fillRect(0, 0, 1000, 800);
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) {
    g.fillStyle = (f + r) % 2 ? '#eee' : '#333';
    g.fillRect(100 + f * 50, 450 - r * 50, 50, 50);
  }
  return c;
}
const asBlob = (c: HTMLCanvasElement) => new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
const STATUS = { available: true, blocked: null as string | null, dailyLimit: 20, usedToday: 0, unlimited: false };
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 25)); };
/** Foto öffnen und zuschneiden (JPEG kodieren) dauert auf einer vollen CI länger als jede feste Pause: auf das Ereignis warten. */
async function until<T>(what: string, get: () => T | null | undefined | false): Promise<T> {
  for (const end = performance.now() + 4000; performance.now() < end; await new Promise(r => setTimeout(r, 10))) {
    const v = get();
    if (v) return v;
  }
  throw new Error(`nicht eingetreten: ${what}`);
}

describe('Stellung aus Bild: Bild', () => {
  it('erkennt ein um 90° verdrehtes Brett an den Feldfarben', () => {
    const c = drawn();
    expect(a1IsLight(c, BoardHomography.from(CORNERS)!)).toBeFalse();
    expect(a1IsLight(c, BoardHomography.from([CORNERS[1], CORNERS[2], CORNERS[3], CORNERS[0]])!)).toBeTrue();
    const plain = document.createElement('canvas');
    plain.width = plain.height = 600;
    expect(a1IsLight(plain, BoardHomography.from(CORNERS)!)).withContext('einfarbig').toBeNull();
  });

  it('gibt nur den Umriss heraus, der Rest ist grau', async () => {
    const photo = await openPhoto(await asBlob(drawn()));
    expect([photo.width, photo.height]).toEqual([1000, 800]);
    const plan = cropPlan(CORNERS, photo.width, photo.height)!;
    const cut = await cutOut(photo.canvas, plan);
    const img = await createImageBitmap(cut.blob);
    expect([img.width, img.height]).toEqual([cut.width, cut.height]);
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const corner = g.getImageData(3, 3, 1, 1).data;   // oben links: außerhalb des Umrisses
    for (const v of [corner[0], corner[1], corner[2]]) expect(Math.abs(v - 128)).toBeLessThan(12);
    URL.revokeObjectURL(photo.url);
  });

  it('ordnet vier Punkte mit a1 auf einem dunklen Feld und gibt das Foto verkleinert in Grau her', () => {
    const c = drawn();
    expect(orderOnPhoto([CORNERS[2], CORNERS[0], CORNERS[3], CORNERS[1]], c)).toEqual(CORNERS);
    const g = grayOf(c, 500)!;
    expect([g.width, g.height, g.data.length]).toEqual([500, 400, 200_000]);
    expect(Math.abs(g.data[10 * 500 + 10] - 76)).withContext('Rot').toBeLessThan(3);
    expect(Math.abs(g.data[240 * 500 + 62] - 51)).withContext('a1 dunkel').toBeLessThan(4);
    expect(grayOf(c, 1600)!.width).withContext('nie vergrößern').toBe(1000);
  });

  it('wirft bei einer Datei, die kein Bild ist', async () => {
    await expectAsync(openPhoto(new Blob(['x'], { type: 'image/heic' }))).toBeRejected();
  });
});

describe('BoardPhotoCornersComponent', () => {
  async function create() {
    await TestBed.configureTestingModule({ imports: [BoardPhotoCornersComponent], providers: [provideTranslateService()] }).compileComponents();
    const f = TestBed.createComponent(BoardPhotoCornersComponent);
    const canvas = drawn();
    const photo: WorkPhoto = { canvas, url: canvas.toDataURL(), width: 1000, height: 800 };
    f.nativeElement.style.cssText = 'display:block;width:580px';
    document.body.appendChild(f.nativeElement);
    f.componentRef.setInput('photo', photo);
    f.detectChanges();
    const svg = f.nativeElement.querySelector('.bc-svg') as SVGSVGElement;
    const fire = (type: string, x: number, y: number) => {
      const m = svg.getScreenCTM()!;
      svg.dispatchEvent(new PointerEvent(type, { clientX: x * m.a + m.e, clientY: y * m.d + m.f, pointerId: 1, bubbles: true, cancelable: true }));
      f.detectChanges();
    };
    const tap = (x: number, y: number) => { fire('pointerdown', x, y); fire('pointerup', x, y); };
    return { f, c: f.componentInstance, tap, fire, el: f.nativeElement as HTMLElement };
  }
  afterEach(() => document.querySelectorAll('[ng-version], [id^=root]').forEach(e => e.remove()));

  it('vier Tipps in beliebiger Reihenfolge → a1 auf dunklem Feld, Gitter und Seite von Weiß', async () => {
    const { c, tap, el } = await create();
    tap(500, 100); tap(100, 500); tap(100, 100);
    expect(el.querySelectorAll('.bc-line').length).toBe(0);
    tap(500, 500);
    const p = c.points().map(q => [Math.round(q.x), Math.round(q.y)]);
    expect(p).toEqual([[100, 500], [100, 100], [500, 100], [500, 500]]);
    expect(el.querySelectorAll('.bc-line').length).toBe(18);
    expect([...el.querySelectorAll('.bc-corner text')].map(t => t.textContent)).toEqual(['a1', 'a8', 'h8', 'h1']);
    expect(el.querySelector('.bc-white')).not.toBeNull();
    tap(300, 300);
    expect(c.points().length).withContext('fünfter Tipp setzt nichts').toBe(4);
  });

  it('vier Ecken von außen (Vorschlag): Gitter da und aufs Brett gezoomt; „Von vorn“ zeigt wieder das ganze Foto', async () => {
    const { f, c, el } = await create();
    const whole = c.viewBox();
    c.points.set([...CORNERS]);
    f.detectChanges();
    expect(el.querySelectorAll('.bc-line').length).toBe(18);
    expect(c.viewBox()).not.toBe(whole);
    c.reset();
    f.detectChanges();
    expect(c.viewBox()).toBe(whole);
    expect(el.querySelectorAll('.bc-line').length).toBe(0);
  });

  it('verschiebt eine Ecke mit Lupe, ohne die Zuordnung neu zu würfeln; auch außerhalb des Bilds', async () => {
    const { f, c, tap, fire, el } = await create();
    for (const p of CORNERS) tap(p.x, p.y);
    c.points.update(p => [p[1], p[2], p[3], p[0]]);   // von Hand gedreht
    f.detectChanges();
    fire('pointerdown', 500, 500);
    expect(el.querySelector('.bc-loupe')).not.toBeNull();
    fire('pointermove', 1040, 520);
    fire('pointerup', 1040, 520);
    expect(el.querySelector('.bc-loupe')).toBeNull();
    expect(Math.round(c.points()[2].x)).toBe(1040);
    expect(Math.round(c.points()[0].y)).withContext('Drehung bleibt').toBe(100);
    c.reset();
    expect(c.points()).toEqual([]);
  });

  it('Pfeiltasten verschieben die Ecke mit dem Fokus', async () => {
    const { f, c, tap, el } = await create();
    tap(100, 500);
    el.querySelector('.bc-corner')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    f.detectChanges();
    expect(c.points()[0].x).toBeGreaterThan(100.5);
  });
});

describe('BoardPhotoDialogComponent', () => {
  let http: HttpTestingController;
  let ref: jasmine.SpyObj<MatDialogRef<unknown>>;
  /** Ergebnis der Brettsuche; Vorgabe: nicht sicher gefunden. */
  let find: (c: HTMLCanvasElement, abort: AbortSignal) => Promise<Corners | null>;
  beforeEach(() => (find = async () => null));

  async function create(photo?: Blob, status: Partial<typeof STATUS> = {}) {
    ref = jasmine.createSpyObj('ref', ['close', 'afterOpened', 'updateSize'], { _containerInstance: {} });
    await TestBed.configureTestingModule({
      imports: [BoardPhotoDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: MAT_DIALOG_DATA, useValue: { photo } }, { provide: MatDialogRef, useValue: ref },
        { provide: BoardSearchService, useValue: { find: (c: HTMLCanvasElement, a: AbortSignal) => find(c, a) } }],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(BoardPhotoDialogComponent);
    f.detectChanges();
    http.expectOne('/api/board-photo/status').flush({ ...STATUS, ...status });
    if (photo) await until('Foto offen', () => f.componentInstance.step() === 'corners');
    await settle();
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement };
  }
  /** Die Lese-Anfrage; sie geht erst nach dem Zuschneiden hinaus. */
  const readRequest = () => until('Lese-Anfrage', () => http.match('/api/board-photo')[0]);
  async function atResult() {
    const x = await create(await asBlob(drawn()));
    x.c.points.set([...CORNERS]);
    x.f.detectChanges();
    void x.c.read();
    const req = await readRequest();
    req.flush({
      placement: '4k3/8/8/8/8/3P4/8/4K3', warnings: [{ code: 'offBoard', squares: [] }],
      uncertain: [{ square: 'd3', reason: 'disagree', alternatives: ['B'] }, { square: 'h1', reason: 'outside', alternatives: [] }],
    });
    x.f.detectChanges();
    await settle();
    x.f.detectChanges();
    return { ...x, req };
  }

  it('ohne Foto: auswählen; beim erreichten Limit gesperrt mit Grund', async () => {
    const { el, c } = await create(undefined, { blocked: 'dailyLimit' });
    expect(c.step()).toBe('pick');
    // Ohne Bild geht nichts verloren: Escape schließt, und der Dialog ist schmal.
    expect(ref.disableClose).toBeFalse();
    expect(ref.updateSize.calls.mostRecent().args).toEqual(['560px']);
    expect(el.querySelector('.bp-error')!.textContent).toContain('analysis.boardPhoto.error.dailyLimit');
    expect((el.querySelector('.bp-choose') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('„Foto aufnehmen“ nur mit Finger als Haupteingabe, sonst ist „Bild auswählen“ der Hauptknopf (d16)', async () => {
    const mouse = await create();
    expect(mouse.el.querySelector('.bp-camera')).toBeNull();
    expect(mouse.el.querySelector('.bp-choose')!.classList).toContain('mat-mdc-unelevated-button');
    mouse.f.destroy();
    TestBed.resetTestingModule();
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake(q => q === '(pointer: coarse)' ? { matches: true } as MediaQueryList : real(q));
    const touch = await create();
    expect(touch.el.querySelector('.bp-camera')!.classList).toContain('mat-mdc-unelevated-button');
    expect(touch.el.querySelector('.bp-choose')!.classList).toContain('mat-mdc-outlined-button');
  });

  it('mit übergebenem Foto beginnt er bei den Ecken; zu kleine Bretter werden nicht gelesen', async () => {
    const { f, c, el } = await create(await asBlob(drawn()));
    expect(c.step()).toBe('corners');
    expect(ref.disableClose).toBeTrue();
    expect(ref.updateSize.calls.mostRecent().args).toEqual(['1080px']);
    expect((el.querySelector('.bp-read') as HTMLButtonElement).disabled).toBeTrue();
    c.points.set([...CORNERS]);
    f.detectChanges();
    expect(c.small()).toBeFalse();
    expect((el.querySelector('.bp-read') as HTMLButtonElement).disabled).toBeFalse();
    c.points.set([{ x: 100, y: 240 }, { x: 100, y: 100 }, { x: 240, y: 100 }, { x: 240, y: 240 }]);   // 17 px
    expect([c.small(), c.tooSmall()]).toEqual([true, false]);
    c.points.set([{ x: 100, y: 200 }, { x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }]);   // 12 px
    expect([c.tooSmall(), c.canRead()]).toEqual([true, false]);
  });

  it('legt das gefundene Gitter gleich darüber, liest aber erst auf Knopfdruck; „Von vorn“ löscht es und sucht nicht erneut', async () => {
    let calls = 0;
    find = async () => { calls++; return [...CORNERS]; };
    const { f, c, el } = await create(await asBlob(drawn()));
    expect(c.points()).toEqual([...CORNERS]);
    expect(el.querySelectorAll('.bc-line').length).toBe(18);
    expect(el.querySelector('.bp-hint')!.textContent).toContain('analysis.boardPhoto.foundHint');
    expect((el.querySelector('.bp-read') as HTMLButtonElement).disabled).toBeFalse();
    http.expectNone('/api/board-photo');
    c.rotate();
    f.detectChanges();
    expect(c.points()[0]).withContext('Drehen wie bisher').not.toEqual(CORNERS[0]);
    (el.querySelector('.bp-reset') as HTMLButtonElement).click();
    f.detectChanges();
    await settle();
    f.detectChanges();
    expect(c.points()).toEqual([]);
    expect(el.querySelector('.bp-hint')!.textContent).toContain('analysis.boardPhoto.cornersHint');
    expect(el.querySelector('.bp-none')).withContext('es wurde ja gefunden').toBeNull();
    c.points.set([...CORNERS]);
    f.detectChanges();
    expect(el.querySelector('.bp-hint')!.textContent).withContext('selbst gesetzt').toContain('analysis.boardPhoto.checkHint');
    expect(calls).toBe(1);
  });

  it('nicht sicher gefunden (oder Suche gescheitert): antippen wie bisher, mit Hinweis', async () => {
    for (const f1 of [async () => null, async () => { throw new Error('x'); }]) {
      find = f1;
      const { c, el } = await create(await asBlob(drawn()));
      expect(c.points()).toEqual([]);
      expect(el.querySelector('.bp-none')!.textContent).toContain('analysis.boardPhoto.notFound');
      expect(el.querySelector('.bp-hint')!.textContent).toContain('analysis.boardPhoto.cornersHint');
      TestBed.resetTestingModule();
    }
  });

  it('wer während der Suche selbst tippt, hat Vorrang: abgebrochen, das späte Ergebnis zählt nicht', async () => {
    let finish!: (c: Corners | null) => void, abort!: AbortSignal;
    find = (_, a) => { abort = a; return new Promise(r => (finish = r)); };
    const { f, c, el } = await create(await asBlob(drawn()));
    expect(el.querySelector('.bp-hint')!.textContent).toContain('analysis.boardPhoto.searching');
    expect(el.querySelector('.bp-hint mat-spinner')).not.toBeNull();
    c.points.set([{ x: 5, y: 5 }]);
    f.detectChanges();
    expect(abort.aborted).toBeTrue();
    c.cornersView()!.reset();
    f.detectChanges();
    finish([...CORNERS]);
    await settle();
    f.detectChanges();
    expect(c.points()).toEqual([]);
    expect(c.search()).toBe('idle');
  });

  it('Schließen bricht die Suche ab', async () => {
    let abort!: AbortSignal;
    find = (_, a) => { abort = a; return new Promise(() => { /* läuft */ }); };
    const { f } = await create(await asBlob(drawn()));
    expect(abort.aborted).toBeFalse();
    f.destroy();
    expect(abort.aborted).toBeTrue();
  });

  it('sendet nur den Ausschnitt mit den Ecken darin und zeigt das Ergebnis mit Markierungen', async () => {
    const { req, c, el } = await atResult();
    const form = req.request.body as FormData;
    const nums = (form.get('corners') as string).split(',').map(Number);
    expect(nums.length).toBe(8);
    const size = c.crop()!;
    nums.forEach((n, i) => { expect(n).toBeGreaterThan(0); expect(n).toBeLessThan(i % 2 ? size.height : size.width); });
    expect((form.get('file') as File).type).toBe('image/jpeg');
    expect(size.width / size.height).withContext('nicht das ganze 1000×800-Foto').toBeLessThan(1.2);
    expect(c.step()).toBe('result');
    expect(c.selected()).toBe('d3');
    expect(el.querySelectorAll('.bp-q').length).toBe(2);
    expect(el.querySelectorAll('cg-board square.ps-check').length).toBe(2);
    expect(el.querySelectorAll('cg-board square.ps-selected').length).toBe(1);
    expect(el.querySelector('.bp-sel')).not.toBeNull();
  });

  it('Alternative übernehmen setzt die Figur und geht weiter; „Übernehmen“ schließt mit der FEN', async () => {
    const { f, c, el } = await atResult();
    (el.querySelector('.bp-alt') as HTMLButtonElement).click();
    f.detectChanges();
    expect(c.setup()!.placement()).toBe('4k3/8/8/8/8/3B4/8/4K3');
    expect(c.open().map(u => u.square)).toEqual(['h1']);
    expect(c.selected()).toBe('h1');
    c.setup()!.side = 'b';
    (el.querySelector('.bp-apply') as HTMLButtonElement).click();
    expect(ref.close).toHaveBeenCalledOnceWith('4k3/8/8/8/8/3B4/8/4K3 b - - 0 1');
  });

  it('Tipp ins Foto markiert das Feld auch auf dem Brett', async () => {
    const { f, c, el } = await atResult();
    const svg = el.querySelector('.bp-photo') as SVGSVGElement;
    document.body.appendChild(f.nativeElement);
    const m = svg.getScreenCTM()!, q = BoardHomography.from(c.crop()!.corners)!.toPhoto(4.5, 7.5);
    svg.dispatchEvent(new MouseEvent('click', { clientX: q.x * m.a + m.e, clientY: q.y * m.d + m.f, bubbles: true }));
    expect(c.selected()).toBe('e8');
    f.nativeElement.remove();
  });

  it('Ergebnis drehen benennt Felder, Markierungen und Stellung um, ohne neu zu lesen', async () => {
    const { f, c } = await atResult();
    c.setup()!.side = 'b';
    c.rotateResult();
    f.detectChanges();
    expect(c.setup()!.placement()).toBe(rotated('4k3/8/8/8/8/3P4/8/4K3'));
    expect(c.setup()!.side).toBe('b');
    expect(c.open()[0].square).toBe('f4');
    http.verify();
  });

  it('Absage des Servers: zurück zu den Ecken mit Grund', async () => {
    const { f, c, el } = await create(await asBlob(drawn()));
    c.points.set([...CORNERS]);
    void c.read();
    (await readRequest()).flush({ reason: 'monthlyBudget' }, { status: 409, statusText: 'x' });
    http.expectOne('/api/board-photo/status').flush({ ...STATUS, blocked: 'monthlyBudget' });
    f.detectChanges();
    expect(c.step()).toBe('corners');
    expect(c.canRead()).toBeFalse();
    expect(el.textContent).toContain('analysis.boardPhoto.error.monthlyBudget');
  });
});

describe('BoardSearchService (echter Worker)', () => {
  it('findet das gezeichnete Brett in Fotokoordinaten, a1 dunkel; abgebrochen: null', async () => {
    const s = TestBed.inject(BoardSearchService), photo = document.createElement('canvas');
    photo.width = 3000; photo.height = 2400;   // größer als das Suchbild
    photo.getContext('2d')!.drawImage(drawn(), 0, 0, 3000, 2400);
    const found = await s.find(photo, new AbortController().signal);
    expect(found).not.toBeNull();
    found!.forEach((p, i) => expect(Math.hypot(p.x - CORNERS[i].x * 3, p.y - CORNERS[i].y * 3)).withContext(`Ecke ${i}`).toBeLessThan(6));
    const abort = new AbortController(), late = s.find(photo, abort.signal);
    abort.abort();
    expect(await late).toBeNull();
    expect(await s.find(document.createElement('canvas'), new AbortController().signal)).toBeNull();
  });
});

function rotated(p: string): string {
  // a1→h1→h8→a8: (Linie, Reihe) → (7 − Reihe, Linie)
  const at: Record<string, string> = {};
  p.split('/').forEach((row, i) => { let f = 0; for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { at[`${i},${7 - f}`] = ch; f++; } } });
  return Array.from({ length: 8 }, (_, i) => {
    let s = '', e = 0;
    const rank = 7 - i;
    for (let f = 0; f < 8; f++) { const ch = at[`${f},${7 - rank}`]; if (!ch) { e++; continue; } if (e) s += e; e = 0; s += ch; }
    return s + (e || '');
  }).join('/');
}

describe('BoardPhotoButtonComponent', () => {
  function create(loggedIn: boolean, available = true) {
    const dialog = jasmine.createSpyObj<MatDialog>('dialog', ['open']);
    dialog.open.and.returnValue({ afterClosed: () => of('8/8/8/8/8/8/8/8 w - - 0 1') } as never);
    TestBed.configureTestingModule({
      imports: [BoardPhotoButtonComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { isLoggedIn: loggedIn } }, { provide: MatDialog, useValue: dialog }],
    });
    const f = TestBed.createComponent(BoardPhotoButtonComponent);
    f.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    if (loggedIn) http.expectOne('/api/board-photo/status').flush({ ...STATUS, available, blocked: 'dailyLimit' });
    else http.expectNone('/api/board-photo/status');
    f.detectChanges();
    return { f, dialog, button: f.nativeElement.querySelector('button') as HTMLButtonElement | null };
  }

  it('Gäste und abgeschaltet: kein Knopf', () => {
    expect(create(false).button).toBeNull();
    TestBed.resetTestingModule();
    expect(create(true, false).button).toBeNull();
  });

  it('auch beim erreichten Limit sichtbar; reicht die Stellung weiter', async () => {
    const { f, dialog, button } = create(true);
    let fen = '';
    f.componentInstance.apply.subscribe(v => (fen = v));
    button!.click();
    await settle();
    expect(dialog.open).toHaveBeenCalled();
    expect(dialog.open.calls.mostRecent().args[1]!.width).toBe('560px');
    expect(fen).toContain(' w ');
  });
});

describe('BoardPhotoButtonComponent – geteiltes Bild (?sharePhoto=)', () => {
  async function open(url: string) {
    const dialog = jasmine.createSpyObj<MatDialog>('dialog', ['open']);
    dialog.open.and.returnValue({ afterClosed: () => of(undefined) } as never);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        provideRouter([{ path: 'analysis', component: BoardPhotoButtonComponent }]),
        { provide: AuthService, useValue: { isLoggedIn: true } }, { provide: MatDialog, useValue: dialog }],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/board-photo/status').flush(STATUS);
    return { dialog, http };
  }

  it('holt das gewählte Bild, räumt erst danach die Ablage und öffnet den Dialog damit', async () => {
    const { dialog, http } = await open('/analysis?sharePhoto=abc&i=1&fen=x');
    http.expectNone({ method: 'DELETE', url: '/api/scoresheets/share/abc' });
    http.expectOne('/api/scoresheets/share/abc/1').flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    http.expectOne({ method: 'DELETE', url: '/api/scoresheets/share/abc' }).flush(null);
    await settle();
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect((dialog.open.calls.mostRecent().args[1]!.data as { photo: File }).photo.type).toBe('image/jpeg');
    expect(TestBed.inject(Router).url).toBe('/analysis?fen=x');
  });

  it('abgelaufen: Hinweis statt Dialog', async () => {
    const { dialog, http } = await open('/analysis?sharePhoto=old&i=0');
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    http.expectOne('/api/scoresheets/share/old/0').flush(new Blob(), { status: 404, statusText: 'x' });
    expect(warn).toHaveBeenCalledWith('scoresheet.shareExpired');
    expect(dialog.open).not.toHaveBeenCalled();
  });
});

describe('ZoomPaneComponent', () => {
  it('vergrößert über die Breite und bleibt in den Grenzen', () => {
    TestBed.configureTestingModule({ imports: [ZoomPaneComponent], providers: [provideTranslateService()] });
    const f = TestBed.createComponent(ZoomPaneComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement, inner = el.querySelector('.zp-inner') as HTMLElement;
    (el.querySelector('.zp-in') as HTMLButtonElement).click();
    f.detectChanges();
    expect(inner.style.width).toBe('150%');
    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    el.querySelector('.zp-scroll')!.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBeTrue();
    expect(f.componentInstance.zoom()).toBeCloseTo(1.8, 5);
    f.componentInstance.zoomTo(99);
    expect(f.componentInstance.zoom()).toBe(5);
    (el.querySelector('.zp-fit') as HTMLButtonElement).disabled = false;
    f.componentInstance.zoomTo(1);
    expect(f.componentInstance.zoom()).toBe(1);
  });
});
