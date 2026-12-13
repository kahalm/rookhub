import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { singleColumnSignal } from './single-column';

@Component({ standalone: true, template: '' })
class HostComponent {
  readonly single = singleColumnSignal();
}

describe('singleColumnSignal (Boox hochkant im App-Vollbild, 2026-12-13)', () => {
  let fsEl: Element | null;

  function setup(media: { narrow: boolean; portrait: boolean }) {
    fsEl = null;
    spyOnProperty(document, 'fullscreenElement', 'get').and.callFake(() => fsEl);
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({
      matches: q.includes('orientation') ? media.portrait : media.narrow,
      addEventListener: () => {}, removeEventListener: () => {},
    }) as unknown as MediaQueryList);
    return TestBed.createComponent(HostComponent);
  }
  function fullscreen(el: Element | null) { fsEl = el; document.dispatchEvent(new Event('fullscreenchange')); }

  it('breit und hochkant: einspaltig nur im App-Vollbild, danach wieder zweispaltig', () => {
    const single = setup({ narrow: false, portrait: true }).componentInstance.single;
    expect(single()).toBeFalse();
    fullscreen(document.documentElement);
    expect(single()).toBeTrue();
    fullscreen(null);
    expect(single()).toBeFalse();
  });

  it('nur das Brett im Vollbild zählt nicht', () => {
    const single = setup({ narrow: false, portrait: true }).componentInstance.single;
    fullscreen(document.createElement('div'));
    expect(single()).toBeFalse();
  });

  it('quer bleibt auch im App-Vollbild zweispaltig', () => {
    const wide = setup({ narrow: false, portrait: false }).componentInstance.single;
    fullscreen(document.documentElement);
    expect(wide()).toBeFalse();
  });

  it('unter 900 px immer einspaltig', () => {
    expect(setup({ narrow: true, portrait: false }).componentInstance.single()).toBeTrue();
  });

  it('meldet den Vollbild-Listener mit der Komponente ab', () => {
    const fixture = setup({ narrow: false, portrait: true });
    const single = fixture.componentInstance.single;
    fixture.destroy();
    fullscreen(document.documentElement);
    expect(single()).toBeFalse();
  });
});
