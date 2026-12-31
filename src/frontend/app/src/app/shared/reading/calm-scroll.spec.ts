import { showCalmly } from './calm-scroll';

describe('Ruhezone im Lesetext', () => {
  let box: HTMLElement;
  let targets: number[];
  const move = (n: number) => box.querySelectorAll<HTMLElement>('.m')[n];

  /** Kasten 200 px hoch; je Eintrag eine Zeile mit 20 px und darunter ein Kommentar der angegebenen Höhe. */
  function make(...comments: number[]): void {
    box = document.createElement('div');
    box.style.cssText = 'height:200px;overflow-y:auto;position:relative';
    box.innerHTML = '<div class="tail">' + comments.map(h => `<div class="line" style="height:20px"><button class="m" style="display:block;height:20px;padding:0;border:0">x</button></div><p class="comment" style="height:${h}px;margin:0"></p>`).join('') + '</div>';
    document.body.append(box);
    targets = [];
    spyOn(box, 'scrollTo').and.callFake(((o: ScrollToOptions) => { targets.push(o.top!); box.scrollTop = o.top!; }) as never);
  }
  const show = (n: number) => { showCalmly(move(n), box.querySelector<HTMLElement>('.tail')!); return targets.length; };
  afterEach(() => box.remove());

  it('steht still, solange Zug und Kommentar ganz zu sehen sind', () => {
    make(30, 30, 30, 30, 30, 30);
    expect([show(0), show(1), show(2)]).toEqual([0, 0, 0]);
  });

  it('ein abgeschnittener Kommentar rückt einmal in die Mitte, danach ist wieder Ruhe', () => {
    make(30, 30, 30, 30, 30, 30);
    expect(show(3)).toBe(1);
    expect(targets).withContext('Zug und Kommentar (50 px) mittig in 200 px').toEqual([75]);
    expect([show(4), show(2)]).withContext('die Nachbarn sind zu sehen').toEqual([1, 1]);
  });

  it('der letzte Kommentar bekommt unten Luft', () => {
    make(30, 30, 30, 30, 30, 30);
    show(5);
    expect(targets).toEqual([175]);
  });

  it('ein Kommentar höher als der Kasten beginnt oben und wird nicht hin und her geschoben', () => {
    make(100, 400, 30);
    expect([show(1), show(1)]).toEqual([1, 1]);
    expect(targets).toEqual([112]);
  });

  it('passt alles hinein, bleibt der Text ohne Luft und ohne Rollbalken', () => {
    make(30, 30);
    expect(show(1)).toBe(0);
    expect(box.scrollHeight).toBe(200);
  });

  it('folgt auf einen langen Text ein kurzer, verschwindet die Luft wieder', () => {
    make(100, 100, 100);
    show(2);
    expect(box.querySelector<HTMLElement>('.tail')!.style.paddingBottom).toBe('90px');
    box.querySelectorAll('.line, .comment').forEach((e, i) => { if (i > 1) e.remove(); });
    show(0);
    expect(box.scrollHeight).toBe(200);
  });
});
