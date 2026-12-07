// Static asset size and release payload budget checks.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const KiB = 1024;
// index.html の予算: 2026-12-04 に 640→704 KiB、2026-12-05 に 768 KiB(appShell 832 KiB)へ引き上げ(編集機能・サンプル図面・線種等の追加分。ユーザー承認済み)
const REQUIRED_PUBLIC_ASSETS = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'simplecad.ico',
  'robots.txt',
  'sitemap.xml',
  '.well-known/security.txt',
];
const ICON_ASSETS = [
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'simplecad.ico',
];
const TOP_LEVEL_DOCS = [
  'README.md',
  'CONTRIBUTING.md',
  'BRANCH_PROTECTION.md',
  'CHANGELOG.md',
  'SUPPORT.md',
  'RELEASE.md',
  'SECURITY.md',
  'PRIVACY.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
];
const GENERATED_EXPORTS = [
  'drawing.json',
  'drawing.svg',
  'drawing.png',
  'drawing.pdf',
];

let pass = 0;
let fail = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    results.push(`  ✅ ${name}`);
  } else {
    fail++;
    results.push(`  ❌ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z']);
  return out.toString('utf8').split('\0').filter(Boolean).map(file => file.replace(/\\/g, '/'));
}

function sizeOf(file) {
  return existsSync(file) ? statSync(file).size : 0;
}

function sum(files) {
  return files.reduce((total, file) => total + sizeOf(file), 0);
}

function formatBytes(bytes) {
  return `${Math.round(bytes / KiB)} KiB`;
}

function matchesAny(file, suffixes) {
  return suffixes.some(suffix => file.toLowerCase().endsWith(suffix));
}

const tracked = trackedFiles();
const trackedSet = new Set(tracked);
const missingPublicAssets = REQUIRED_PUBLIC_ASSETS.filter(file => !existsSync(file));
const emptyPublicAssets = REQUIRED_PUBLIC_ASSETS.filter(file => existsSync(file) && sizeOf(file) <= 0);
const appShellTotal = sum(REQUIRED_PUBLIC_ASSETS);
const iconTotal = sum(ICON_ASSETS);
const docsTotal = sum(TOP_LEVEL_DOCS);
const oversizedTopLevelDocs = TOP_LEVEL_DOCS
  .filter(file => sizeOf(file) > 64 * KiB)
  .map(file => `${file} ${formatBytes(sizeOf(file))}`);
const oversizedPublicAssets = REQUIRED_PUBLIC_ASSETS
  .filter(file => sizeOf(file) > 768 * KiB)
  .map(file => `${file} ${formatBytes(sizeOf(file))}`);
const generatedExportsTracked = GENERATED_EXPORTS.filter(file => trackedSet.has(file));
const shortcutFilesTracked = tracked.filter(file => matchesAny(file, ['.url', '.lnk']));
const sourceMapsTracked = tracked.filter(file => matchesAny(file, ['.map']));
const nodeModulesTracked = tracked.filter(file => file === 'node_modules' || file.startsWith('node_modules/'));
const largeTrackedPayloads = tracked
  .filter(file => !file.startsWith('test/'))
  .filter(file => sizeOf(file) > 1024 * KiB)
  .map(file => `${file} ${formatBytes(sizeOf(file))}`);
const gitignore = existsSync('.gitignore') ? readFileSync('.gitignore', 'utf8') : '';

check('Required public app shell assets exist',
  missingPublicAssets.length === 0,
  JSON.stringify(missingPublicAssets));
check('Required public app shell assets are non-empty',
  emptyPublicAssets.length === 0,
  JSON.stringify(emptyPublicAssets));
check('index.html stays below the mobile-friendly single-file budget',
  sizeOf('index.html') <= 768 * KiB,
  `index.html=${formatBytes(sizeOf('index.html'))}`);
check('Service Worker stays small enough for cheap update checks',
  sizeOf('sw.js') <= 40 * KiB,
  `sw.js=${formatBytes(sizeOf('sw.js'))}`);
check('Web manifest stays compact',
  sizeOf('manifest.webmanifest') <= 4 * KiB,
  `manifest.webmanifest=${formatBytes(sizeOf('manifest.webmanifest'))}`);
check('Icon bundle stays compact',
  iconTotal <= 64 * KiB,
  `icons=${formatBytes(iconTotal)}`);
check('Public app shell payload stays below release budget',
  appShellTotal <= 832 * KiB,
  `app shell=${formatBytes(appShellTotal)}`);
check('No individual public asset exceeds the app-shell budget',
  oversizedPublicAssets.length === 0,
  JSON.stringify(oversizedPublicAssets));
check('Top-level policy and user docs stay reviewable',
  oversizedTopLevelDocs.length === 0 && docsTotal <= 128 * KiB,
  JSON.stringify({ oversizedTopLevelDocs, docsTotal: formatBytes(docsTotal) }));
check('npm metadata stays compact',
  sizeOf('package.json') + sizeOf('package-lock.json') <= 64 * KiB,
  `package files=${formatBytes(sizeOf('package.json') + sizeOf('package-lock.json'))}`);
check('Generated drawing exports are not tracked',
  generatedExportsTracked.length === 0,
  JSON.stringify(generatedExportsTracked));
check('Local shortcut files are not tracked',
  shortcutFilesTracked.length === 0,
  JSON.stringify(shortcutFilesTracked));
check('Source map artifacts are not tracked',
  sourceMapsTracked.length === 0,
  JSON.stringify(sourceMapsTracked));
check('node_modules is not tracked',
  nodeModulesTracked.length === 0,
  JSON.stringify(nodeModulesTracked.slice(0, 10)));
check('Ignore rules cover generated exports and local shortcuts',
  ['*.url', '*.lnk', 'drawing.pdf', 'drawing.svg', 'drawing.png', 'drawing.json'].every(line => gitignore.split(/\r?\n/).includes(line)),
  '.gitignore is missing a release-payload rule');
check('Tracked release payload has no unexpected large file',
  largeTrackedPayloads.length === 0,
  JSON.stringify(largeTrackedPayloads));

console.log('\n==== SimpleCAD サイズ予算検証結果 ====');
console.log(results.join('\n'));
console.log(`\n合計: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
