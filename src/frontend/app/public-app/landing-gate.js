// Nur in den VORGERENDERTEN öffentlichen Seiten (landing.html / landing-de.html und die Detailseiten feature-*.html,
// scripts/prerender-landing.mjs) eingebunden, im <head> vor dem ersten Bild. Extern statt inline: die CSP erlaubt nur Skripte von 'self'.
//
// 1. Design-Modus wie ThemeService (geteiltes Cookie rookhub_theme → localStorage rookhub_app_theme → dunkel), damit die
//    Seite nicht hell aufblitzt, bevor Angular startet. E-Ink (rookhub_eink = '1') bleibt hell.
// 2. NUR auf der Startseite (/, /de, /en): angemeldet (rookhub_user) oder mit Abfrage in der Adresse (Einmal-Code ?h=…)
//    geht es gleich weiter aufs Dashboard — die vorgerenderte Seite wird dann ausgeblendet (landing.scss:
//    html.rh-landing-skip), statt kurz aufzublitzen. Die Detailseiten sehen auch Angemeldete.
(function () {
  var html = document.documentElement;
  function local(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function cookie(name) {
    try {
      var hit = document.cookie.split(';').map(function (c) { return c.trim(); })
        .filter(function (c) { return c.indexOf(name + '=') === 0; })[0];
      return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
    } catch (e) { return null; }
  }
  var pref = cookie('rookhub_theme') || local('rookhub_app_theme') || 'dark';
  var systemDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  if (local('rookhub_eink') !== '1' && (pref === 'dark' || (pref === 'system' && systemDark))) {
    html.classList.add('dark-theme');
  }
  var path = window.location.pathname;
  var isStart = path === '/' || path === '/de' || path === '/en';
  if (isStart && (local('rookhub_user') || window.location.search.length > 1)) html.classList.add('rh-landing-skip');
})();
