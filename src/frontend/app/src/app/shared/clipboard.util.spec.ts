import { copyImage, copyText, shareOrCopy } from './clipboard.util';

type Served = { __karma__?: { files?: Record<string, unknown> } };

function fakeNav(write: (t: string) => Promise<void>, share?: (d: ShareData) => Promise<void>): Navigator {
  return { clipboard: { writeText: write }, share } as unknown as Navigator;
}
const win = (coarse: boolean) => ({ matchMedia: () => ({ matches: coarse }) }) as unknown as Window;

describe('clipboard.util (Defender-Fehlalarm 03.12.2026)', () => {
  it('copyText ruft writeText SYNCHRON im selben Aufruf (kein await davor) und nur mit reinem Text', async () => {
    const write = jasmine.createSpy('writeText').and.resolveTo();
    const p = copyText('https://x/puzzles/book/1?single=1', fakeNav(write));
    expect(write).toHaveBeenCalledOnceWith('https://x/puzzles/book/1?single=1');   // schon vor dem ersten Mikrotask
    expect(await p).toBeTrue();
  });

  it('copyText meldet false bei Ablehnung, fehlender Zwischenablage, werfendem writeText und leerem Text', async () => {
    expect(await copyText('a', fakeNav(() => Promise.reject(new Error('denied'))))).toBeFalse();
    expect(await copyText('a', {} as Navigator)).toBeFalse();
    expect(await copyText('a', undefined)).toBeFalse();
    expect(await copyText('a', fakeNav(() => { throw new Error('sync'); }))).toBeFalse();
    const write = jasmine.createSpy('writeText').and.resolveTo();
    expect(await copyText('', fakeNav(write))).toBeFalse();
    expect(write).not.toHaveBeenCalled();
  });

  it('shareOrCopy: am PC sofort kopieren, am Handy das Teilen-Blatt; Abbruch = nichts, andere Panne = kopieren', async () => {
    const write = jasmine.createSpy('writeText').and.resolveTo();
    const share = jasmine.createSpy('share').and.resolveTo();
    const pc = shareOrCopy('u', {}, fakeNav(write, share), win(false));
    expect(write).toHaveBeenCalledOnceWith('u');
    expect(await pc).toBe('copied');
    expect(share).not.toHaveBeenCalled();

    write.calls.reset();
    expect(await shareOrCopy('u', { title: 't' }, fakeNav(write, share), win(true))).toBe('shared');
    expect(share).toHaveBeenCalledOnceWith({ title: 't', url: 'u' });
    expect(write).not.toHaveBeenCalled();

    const abort = () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' }));
    expect(await shareOrCopy('u', {}, fakeNav(write, abort), win(true))).toBe('aborted');
    expect(write).not.toHaveBeenCalled();
    expect(await shareOrCopy('u', {}, fakeNav(write, () => Promise.reject(new Error('n'))), win(true))).toBe('copied');
    expect(await shareOrCopy('u', {}, fakeNav(() => Promise.reject(new Error('d'))), win(false))).toBe('failed');
  });

  it('kein Quelltext aller Oberflächen schreibt an clipboard.util vorbei (writeText/write, ClipboardItem, execCommand)', async () => {
    const served = (globalThis as Served).__karma__?.files ?? {};
    const urls = Object.keys(served).filter(u => /^\/base\/src[\w-]*\/.+\.(ts|html)$/.test(u)
      && !u.endsWith('.spec.ts') && !u.endsWith('/shared/clipboard.util.ts') && !u.includes('/environments/changelog'));
    expect(urls.length).withContext('Quelltexte nicht ausgeliefert (karma.conf.js files)').toBeGreaterThan(500);
    const bad = /clipboard\??\.write(Text)?\s*\(|\bclip\.writeText\s*\(|\bClipboardItem\b|execCommand\s*\(\s*['"](copy|cut)['"]/;
    const hits: string[] = [];
    await Promise.all(urls.map(async url => {
      const text = await (await fetch(url)).text();
      if (bad.test(text)) hits.push(url.replace('/base/', ''));
    }));
    expect(hits).withContext('Zwischenablage nur über copyText/shareOrCopy (shared/clipboard.util.ts)').toEqual([]);
  });
});

describe('copyImage', () => {
  const png = () => Promise.resolve(new Blob(['x'], { type: 'image/png' }));

  it('schreibt sofort im Aufruf, auch wenn das Bild noch entsteht', async () => {
    const write = jasmine.createSpy('write').and.callFake(async (items: ClipboardItem[]) => { await items[0].getType('image/png'); });
    let ready!: (b: Blob) => void;
    const done = copyImage(new Promise<Blob>(r => { ready = r; }), { clipboard: { write } });
    expect(write).toHaveBeenCalledTimes(1);
    ready(await png());
    expect(await done).toBeTrue();
  });

  it('false ohne Zwischenablage, bei Ablehnung und wenn das Bild scheitert', async () => {
    expect(await copyImage(png(), {})).toBeFalse();
    expect(await copyImage(png(), { clipboard: { write: () => Promise.reject(new Error('x')) } })).toBeFalse();
    const write = async (items: ClipboardItem[]) => { await items[0].getType('image/png'); };
    expect(await copyImage(Promise.reject(new Error('x')), { clipboard: { write } })).toBeFalse();
    expect(await copyImage(Promise.reject(new Error('x')), {})).toBeFalse();
  });
});
