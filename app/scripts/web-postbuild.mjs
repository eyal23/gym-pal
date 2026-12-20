// After `expo export --platform web`: turn dist/ into an installable home-screen web app for
// GitHub Pages. Usage: node scripts/web-postbuild.mjs dist /gym-pal
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dist = 'dist', base = '/gym-pal'] = process.argv.slice(2);
const b = base.replace(/\/$/, '');

copyFileSync('web/sw.js', join(dist, 'sw.js'));
copyFileSync('web/register-sw.js', join(dist, 'register-sw.js'));
copyFileSync('web/away.html', join(dist, 'away.html')); // shown in a tab that another tab took over
mkdirSync(join(dist, 'privacy'), { recursive: true });
copyFileSync('web/privacy.html', join(dist, 'privacy', 'index.html')); // static privacy policy at /gym-pal/privacy/
copyFileSync('web/icon-512.png', join(dist, 'icon-512.png'));
copyFileSync('web/icon-180.png', join(dist, 'apple-touch-icon.png'));
rmSync(join(dist, 'demo-data.json'), { force: true }); // local demo data never ships
writeFileSync(join(dist, '.nojekyll'), ''); // let Pages serve the _expo folder

writeFileSync(
  join(dist, 'manifest.webmanifest'),
  JSON.stringify(
    {
      name: 'Gym Pal',
      short_name: 'Gym Pal',
      start_url: `${b}/`,
      scope: `${b}/`,
      display: 'standalone',
      background_color: '#0B0C0F',
      theme_color: '#0B0C0F',
      icons: [{ src: `${b}/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
    },
    null,
    2,
  ),
);

// The page behind the app must be dark too, or iOS shows white/grey strips under the status bar
// and the home bar. The app repaints it when the theme changes (lib/theme.ts).
const pageStyle = `<style>
      html, body { background-color: #0B0C0F; }
      html, body, #root { height: var(--app-height, 100%) !important; }
    </style>`;

// Opened from the iPhone home screen, iOS can report a page height that leaves out the status bar,
// so the app ends short of the bottom edge and a blank strip shows under the tab bar. When the
// page is shorter than the screen, stretch it to the full screen height.
// iOS only: on Android the screen height also counts the status bar and the navigation bar, which
// the home-screen app doesn't get, so stretching to it pushed the tab bar off the bottom edge.
const fullScreenFix = `<script>
(function () {
  var ua = window.navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  if (!ios || /Android/.test(ua)) return;
  var standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  if (!standalone) return;
  var fit = function () {
    var portrait = window.innerHeight >= window.innerWidth;
    var full = portrait ? Math.max(screen.height, screen.width) : Math.min(screen.height, screen.width);
    document.documentElement.style.setProperty('--app-height', Math.max(window.innerHeight, full) + 'px');
  };
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', function () { setTimeout(fit, 300); });
})();
</script>`;

const head = [
  pageStyle,
  fullScreenFix,
  `<link rel="manifest" href="${b}/manifest.webmanifest">`,
  `<link rel="apple-touch-icon" href="${b}/apple-touch-icon.png">`,
  `<meta name="apple-mobile-web-app-capable" content="yes">`,
  `<meta name="mobile-web-app-capable" content="yes">`,
  `<meta name="apple-mobile-web-app-title" content="Gym Pal">`,
  `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`,
  `<script src="${b}/register-sw.js"></script>`,
].join('\n    ');

const indexPath = join(dist, 'index.html');
let html = readFileSync(indexPath, 'utf8');
html = html.replace(
  /<meta name="viewport"[^>]*>/,
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">',
);
html = html.replace('</head>', `    ${head}\n  </head>`);
writeFileSync(indexPath, html);
writeFileSync(join(dist, '404.html'), html); // deep links (e.g. /gym-pal/history) load the app too

if (!existsSync(join(dist, '_expo'))) throw new Error('export looks wrong: no _expo folder');
console.log('web app ready in', dist);
