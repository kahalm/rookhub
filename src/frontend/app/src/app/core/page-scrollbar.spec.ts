/** Offener Dialog darf die Seite dahinter nicht verschieben (31.12.2026): `96vw` zählte die Rollleiste mal mit, mal nicht. */
describe('Rollleiste der Seite', () => {
  it('Seitenbreite in vw bleibt gleich, wenn CDK den Hintergrund sperrt', () => {
    const html = document.documentElement;
    const page = document.createElement('div');
    page.style.cssText = 'width: 96vw; height: 3000px';
    document.body.append(page);
    try {
      expect(getComputedStyle(html).scrollbarGutter).toBe('stable');
      const before = page.offsetWidth;
      html.classList.add('cdk-global-scrollblock');
      expect(page.offsetWidth).toBe(before);
    } finally {
      html.classList.remove('cdk-global-scrollblock');
      page.remove();
    }
  });
});
