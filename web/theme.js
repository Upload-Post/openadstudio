// Runs before the first paint so the page never flashes the wrong theme.
// The choice made in the dashboard wins; without one, the system setting does.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem('openads-theme');
  } catch (error) {
    // storage is off: follow the system
  }
  var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
