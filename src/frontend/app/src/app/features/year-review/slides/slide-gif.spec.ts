import { gifFile, gifFrame, quantize } from './gif-encoder';
import { SlideFormat } from './slide-draw';
import { canShareImages, shareImage } from './slide-export';
import { assetCache } from './slide-fonts';
import { GIF_WIDTH, SLIDE_MS, TITLE_MS, slidesGif } from './slide-gif';

/** Gesamtes Bild einfarbig, als SVG einer Folie. */
const plain = (format: SlideFormat, fill: string) => {
  const [w, h] = format === 'story' ? [1080, 1920] : [1080, 1080];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`;
};
/** Liest die Datei so, wie ein Betrachter es tut. */
async function read(gif: Blob) {
  const decoder = new ImageDecoder({ data: await gif.arrayBuffer(), type: 'image/gif' });
  await decoder.completed;
  await decoder.tracks.ready;
  const track = decoder.tracks.selectedTrack!, frames: { ms: number; size: number[]; rgba: Uint8ClampedArray }[] = [];
  for (let i = 0; i < track.frameCount; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    const size = [image.displayWidth, image.displayHeight], ctx = new OffscreenCanvas(size[0], size[1]).getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    frames.push({ ms: image.duration! / 1000, size, rgba: ctx.getImageData(0, 0, size[0], size[1]).data });
    image.close();
  }
  return { frames, loops: track.repetitionCount };
}

describe('Jahresrückblick: GIF', () => {
  beforeEach(() => assetCache.clear());

  it('alle Folien in Reihenfolge, endlos, Titelblatt kürzer, Breite 720 in beiden Formaten', async () => {
    for (const [format, height] of [['story', 1280], ['post', 720]] as const) {
      const done: number[] = [];
      const gif = await slidesGif(['#f00', '#0f0', '#00f'].map((c, i) => ({ svg: plain(format, c), title: !i })), format, new AbortController().signal, n => done.push(n));
      expect(gif.type).toBe('image/gif');
      expect(await gif.slice(0, 6).text()).toBe('GIF89a');
      const { frames, loops } = await read(gif);
      expect(loops).toBe(Infinity);
      expect(frames.map(f => f.ms)).toEqual([TITLE_MS, SLIDE_MS, SLIDE_MS]);
      for (const f of frames) expect(f.size).toEqual([GIF_WIDTH, height]);
      expect(frames.map(f => [...f.rgba.slice(0, 3)])).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
      expect(done).toEqual([1, 2, 3]);
    }
  });

  it('eine einzige Folie, nicht das Titelblatt: volle Standzeit', async () => {
    const { frames } = await read(await slidesGif([{ svg: plain('post', '#f00'), title: false }], 'post', new AbortController().signal, () => undefined));
    expect(frames.map(x => x.ms)).toEqual([SLIDE_MS]);
  });

  it('Abbruch: wirft und liefert nichts', async () => {
    const run = new AbortController(), done: number[] = [];
    const gif = slidesGif(['#f00', '#0f0'].map(c => ({ svg: plain('post', c), title: false })), 'post', run.signal, n => { done.push(n); run.abort(); });
    await expectAsync(gif).toBeRejected();
    expect(done).toEqual([1]);
  });

  it('bis 256 Farben bleiben genau; Rauschen füllt die Codetabelle mehrmals und kommt richtig an', async () => {
    const width = 320, height = 200, rgba = new Uint8ClampedArray(width * height * 4);
    let seed = 1;
    for (let i = 0; i < rgba.length; i += 4) {
      seed = (seed * 48271) % 2147483647;
      rgba.set([(seed & 7) * 36, (seed >> 3 & 7) * 36, (seed >> 6 & 3) * 85, 255], i);
    }
    const image = { rgba, width, height, ms: 40 };
    const { frames } = await read(gifFile(width, height, [gifFrame(image), gifFrame(image)]));
    expect(frames.length).toBe(2);
    expect(frames[1].rgba.every((v, i) => v === rgba[i])).toBeTrue();
  });

  it('jede Bildlänge um die Breitenwechsel der Codes herum bleibt lesbar', async () => {
    for (let width = 250; width < 262; width++) {
      const rgba = new Uint8ClampedArray(width * 4).fill(255);
      for (let x = 0; x < width; x++) rgba[x * 4] = (x * 7) % 256;
      const { frames } = await read(gifFile(width, 1, [gifFrame({ rgba, width, height: 1, ms: 40 })]));
      expect(frames[0].rgba.length).withContext('Breite ' + width).toBe(width * 4);
      expect(Math.abs(frames[0].rgba[(width - 1) * 4] - rgba[(width - 1) * 4])).withContext('Breite ' + width).toBeLessThan(6);
    }
  });

  it('dunkle Verläufe behalten ihre Stufen', () => {
    const rgba = new Uint8ClampedArray(40 * 4).fill(255);
    for (let i = 0; i < 40; i++) rgba.set([i, i, i], i * 4);
    const { palette, pixels } = quantize(rgba);
    for (let i = 0; i < 40; i++) expect(Math.abs(palette[pixels[i] * 3] - i)).withContext('Grau ' + i).toBeLessThanOrEqual(1);
  });

  it('Teilen: das Gerät bekommt eine GIF-Datei; gefragt wird nach genau dieser Art', async () => {
    const share = jasmine.createSpy().and.resolveTo();
    const canShare = (d: ShareData) => d.files![0].type === 'image/png';
    const nav = { share, canShare } as unknown as Navigator;
    expect(canShareImages(nav)).toBeTrue();
    expect(canShareImages(nav, 'image/gif')).toBeFalse();
    expect(await shareImage(new Blob(['x'], { type: 'image/gif' }), 'a.gif', 'T', nav)).toBe('shared');
    const file: File = share.calls.mostRecent().args[0].files[0];
    expect([file.name, file.type]).toEqual(['a.gif', 'image/gif']);
  });
});
