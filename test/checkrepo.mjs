import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const TEXT_EXTS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.svg',
  '.txt',
  '.webmanifest',
  '.xml',
  '.yaml',
  '.yml',
]);
const TEXT_NAMES = new Set(['.editorconfig', '.gitattributes', '.gitignore']);
const PUBLIC_URL = 'https://machaniconico.github.io/simple-cad/';
const PUBLIC_IMAGE_URL = `${PUBLIC_URL}icon-512.png`;
const SECURITY_ADVISORY_URL = 'https://github.com/machaniconico/simple-cad/security/advisories/new';
const SECURITY_POLICY_URL = 'https://github.com/machaniconico/simple-cad/blob/main/SECURITY.md';

function repoFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(out.toString('utf8').split('\0').filter(Boolean))].sort();
}

function isTextFile(file) {
  const base = path.basename(file);
  return TEXT_NAMES.has(base) || TEXT_EXTS.has(path.extname(file).toLowerCase());
}

function isJsonLike(file) {
  const ext = path.extname(file).toLowerCase();
  return ext === '.json' || ext === '.webmanifest';
}

function hasConflictMarker(line) {
  return /^(?:<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)(?:[ \t]|$)/.test(line);
}

function localReferencePath(asset) {
  return typeof asset === 'string' ? asset.split(/[?#]/, 1)[0] : '';
}

function hasUnsafeLocalPath(asset) {
  const raw = localReferencePath(asset);
  if (!raw || raw.includes('\\') || raw.includes('\0')) return true;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return true;
  }
  return decoded.split('/').some(part => part === '..');
}

function isLocalReference(asset) {
  return !!asset &&
    typeof asset === 'string' &&
    !/^[a-z][a-z0-9+.-]*:/i.test(asset) &&
    !asset.startsWith('//') &&
    !asset.startsWith('/') &&
    !hasUnsafeLocalPath(asset);
}

function normalizeAssetPath(asset) {
  if (!isLocalReference(asset)) return '';
  const clean = localReferencePath(asset).replace(/^\.\/+/, '');
  if (clean === '' || clean === '.') return 'index.html';
  return clean.endsWith('/') ? `${clean}index.html` : clean;
}

function normalizeManifestPath(asset) {
  if (!isLocalReference(asset)) return '';
  const clean = localReferencePath(asset).replace(/^\.\/+/, '');
  return clean === '.' ? '' : clean;
}

function isManifestStartWithinScope(startUrl, scope) {
  const startPath = normalizeManifestPath(startUrl);
  const scopePath = normalizeManifestPath(scope);
  if (!isLocalReference(startUrl) || !isLocalReference(scope)) return false;
  if (!scopePath) return true;
  const scopePrefix = scopePath.endsWith('/') ? scopePath : `${scopePath}/`;
  return startPath === scopePath || startPath.startsWith(scopePrefix);
}

function checkLocalAsset(asset, owner) {
  const file = normalizeAssetPath(asset);
  if (!file) {
    problems.push(`${owner}: non-local asset reference (${asset})`);
    return '';
  }
  if (!existsSync(file)) problems.push(`${owner}: missing asset ${asset}`);
  return file;
}

function pngInfo(file) {
  const bytes = readFileSync(file);
  const sig = bytes.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return null;
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

function quotedListValues(source, constName) {
  const m = source.match(new RegExp(`const\\s+${constName}\\s*=\\s*\\[([^\\]]*)\\]`));
  return m ? [...m[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map(x => x[1] || x[2]) : [];
}

function jsConstString(source, constName) {
  const m = String(source).match(new RegExp(`const\\s+${constName}\\s*=\\s*(['"])(.*?)\\1`));
  return m ? m[2] : '';
}

function cacheNameForAssetBytes(entries) {
  const hash = createHash('sha256');
  for (const entry of entries) {
    const file = String(entry.file || '');
    const bytes = entry.bytes;
    hash.update(file);
    hash.update('\0');
    hash.update(String(bytes.length));
    hash.update('\0');
    hash.update(bytes);
    hash.update('\0');
  }
  const version = BigInt(`0x${hash.digest('hex').slice(0, 15)}`).toString(10);
  return `simplecad-v${version}`;
}

function cacheNameForAssetFiles(files) {
  const entries = [];
  for (const file of files) {
    if (!file || !existsSync(file)) return '';
    entries.push({ file, bytes: readFileSync(file) });
  }
  return cacheNameForAssetBytes(entries);
}

function htmlAttrsFromTag(tag) {
  const attrs = {};
  for (const m of String(tag).matchAll(/\s([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function htmlTags(source, tagName) {
  const tag = String(tagName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...String(source).matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))].map(m => htmlAttrsFromTag(m[0]));
}

function htmlTagWithAttr(source, tagName, attrName, attrValue) {
  const name = String(attrName).toLowerCase();
  const value = String(attrValue).toLowerCase();
  return htmlTags(source, tagName).find(attrs => String(attrs[name] || '').toLowerCase() === value) || null;
}

function htmlMetaContent(source, attrName, attrValue) {
  const meta = htmlTagWithAttr(source, 'meta', attrName, attrValue);
  return meta ? meta.content || '' : '';
}

function htmlTitle(source) {
  const m = String(source).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].trim() : '';
}

function htmlRelList(attrs) {
  return String(attrs.rel || '').toLowerCase().split(/\s+/).filter(Boolean);
}

function htmlRelLinkWithHref(source, rel, href) {
  const wantRel = String(rel).toLowerCase();
  const wantHref = String(href);
  return htmlTags(source, 'link').find(attrs => htmlRelList(attrs).includes(wantRel) && attrs.href === wantHref) || null;
}

function htmlResourceReferences(source) {
  const refs = [];
  const attrMap = {
    audio: ['src'],
    embed: ['src'],
    form: ['action'],
    iframe: ['src'],
    img: ['src', 'srcset'],
    link: ['href'],
    object: ['data'],
    script: ['src'],
    source: ['src', 'srcset'],
    track: ['src'],
    video: ['poster', 'src'],
  };
  for (const [tag, attrs] of Object.entries(attrMap)) {
    for (const tagAttrs of htmlTags(source, tag)) {
      if (tag === 'link' && htmlRelList(tagAttrs).some(rel => rel === 'canonical' || rel === 'sitemap')) continue;
      for (const attr of attrs) {
        const value = tagAttrs[attr];
        if (!value) continue;
        if (attr === 'srcset') {
          for (const part of String(value).split(',')) {
            const candidate = part.trim().split(/\s+/)[0];
            if (candidate) refs.push({ tag, attr, value: candidate });
          }
        } else {
          refs.push({ tag, attr, value });
        }
      }
    }
  }
  return refs;
}

function parseCsp(content) {
  const directives = new Map();
  for (const part of String(content || '').split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length) directives.set(tokens[0].toLowerCase(), tokens.slice(1));
  }
  return directives;
}

function yamlHasTopLevelKey(source, key) {
  const escaped = String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}:\\s*(?:.*)?$`, 'm').test(String(source));
}

function yamlHasLine(source, pattern) {
  return new RegExp(pattern, 'm').test(String(source));
}

function commaSeparatedKeyValues(source) {
  const values = new Map();
  for (const part of String(source).split(/\s*,\s*/)) {
    const [key, ...rest] = part.split('=');
    const cleanKey = String(key || '').trim().toLowerCase();
    if (!cleanKey) continue;
    values.set(cleanKey, rest.join('=').trim().toLowerCase());
  }
  return values;
}

function markdownCommandLine(source, command) {
  return String(source).split(/\r?\n/).find(line => line.trim().startsWith(command)) || '';
}

function runSelfTest() {
  const markerCases = [
    { line: '<<<<<<< HEAD', marker: true },
    { line: '||||||| base', marker: true },
    { line: '=======', marker: true },
    { line: '>>>>>>> branch', marker: true },
    { line: '====== heading text', marker: false },
    { line: 'prefix <<<<<<< HEAD', marker: false },
  ];
  const failures = [];
  for (const item of markerCases) {
    const marker = hasConflictMarker(item.line);
    if (marker !== item.marker) failures.push(`${item.line}: marker=${marker}, expected ${item.marker}`);
  }

  const cases = [
    { asset: './', local: true, normalized: 'index.html' },
    { asset: './index.html?cache=1', local: true, normalized: 'index.html' },
    { asset: 'icons/icon.png', local: true, normalized: 'icons/icon.png' },
    { asset: 'sub/', local: true, normalized: 'sub/index.html' },
    { asset: '/simple-cad/', local: false },
    { asset: 'https://example.test/app.webmanifest', local: false },
    { asset: '//cdn.example.test/icon.png', local: false },
    { asset: '../index.html', local: false },
    { asset: 'icons/../../index.html', local: false },
    { asset: '%2e%2e/index.html', local: false },
    { asset: 'icons\\icon.png', local: false },
  ];
  for (const item of cases) {
    const local = isLocalReference(item.asset);
    if (local !== item.local) failures.push(`${item.asset}: local=${local}, expected ${item.local}`);
    if (item.local) {
      const normalized = normalizeAssetPath(item.asset);
      if (normalized !== item.normalized) failures.push(`${item.asset}: normalized=${normalized}, expected ${item.normalized}`);
    }
  }
  const scopeCases = [
    { start: './', scope: './', ok: true },
    { start: 'app/index.html', scope: 'app/', ok: true },
    { start: 'app', scope: 'app', ok: true },
    { start: 'app2/index.html', scope: 'app/', ok: false },
    { start: '../index.html', scope: './', ok: false },
  ];
  for (const item of scopeCases) {
    const ok = isManifestStartWithinScope(item.start, item.scope);
    if (ok !== item.ok) failures.push(`${item.start} within ${item.scope}: ${ok}, expected ${item.ok}`);
  }

  const html = '<html lang="ja"><head><meta name="theme-color" content="#123456"><link rel="manifest" href="manifest.webmanifest"><script src="app.js"></script><img srcset="icon-192.png 1x, https://cdn.example/icon.png 2x"></head>';
  const htmlTag = htmlTagWithAttr(html, 'html', 'lang', 'ja');
  if (!htmlTag) failures.push('html parser: missing html lang');
  if (htmlMetaContent(html, 'name', 'theme-color') !== '#123456') failures.push('html parser: missing meta content');
  if (!htmlRelLinkWithHref(html, 'manifest', 'manifest.webmanifest')) failures.push('html parser: missing rel link');
  const refs = htmlResourceReferences(html).map(ref => ref.value);
  for (const expected of ['manifest.webmanifest', 'app.js', 'icon-192.png', 'https://cdn.example/icon.png']) {
    if (!refs.includes(expected)) failures.push(`html resources: missing ${expected}`);
  }
  const canonicalRefs = htmlResourceReferences(`<link rel="canonical" href="${PUBLIC_URL}">`).map(ref => ref.value);
  if (canonicalRefs.includes(PUBLIC_URL)) failures.push('html resources: canonical URL should not be treated as a loaded resource');
  const sitemapRefs = htmlResourceReferences('<link rel="sitemap" href="sitemap.xml">').map(ref => ref.value);
  if (sitemapRefs.includes('sitemap.xml')) failures.push('html resources: sitemap link should not be treated as a loaded resource');
  if (htmlTitle('<title>SimpleCAD</title>') !== 'SimpleCAD') failures.push('html title parser: missing title');
  const csp = parseCsp("default-src 'self'; object-src 'none'");
  if (!csp.get('default-src')?.includes("'self'")) failures.push('csp parser: missing default-src self');
  if (!csp.get('object-src')?.includes("'none'")) failures.push('csp parser: missing object-src none');
  const yaml = 'name: CI\non:\n  push:\n  pull_request:\njobs:\n  test:\n    name: test\n';
  if (!yamlHasTopLevelKey(yaml, 'on')) failures.push('yaml parser: missing top-level on');
  if (!yamlHasLine(yaml, '^\\s+pull_request:\\s*$')) failures.push('yaml parser: missing pull_request line');
  const viewportValues = commaSeparatedKeyValues('width=device-width, initial-scale=1.0, viewport-fit=cover');
  if (viewportValues.get('width') !== 'device-width') failures.push('viewport parser: missing width');
  if (viewportValues.get('initial-scale') !== '1.0') failures.push('viewport parser: missing initial-scale');
  const readme = '```bash\nnpm run ci # all checks\nnode test/verify.mjs # 717 checks\n```';
  if (!markdownCommandLine(readme, 'npm run ci').includes('all checks')) failures.push('markdown command parser: missing npm run ci');
  if (!markdownCommandLine(readme, 'node test/verify.mjs').includes('717')) failures.push('markdown command parser: missing verify count');
  const cacheNameA = cacheNameForAssetBytes([{ file: 'index.html', bytes: Buffer.from('one') }]);
  const cacheNameB = cacheNameForAssetBytes([{ file: 'index.html', bytes: Buffer.from('two') }]);
  if (!/^simplecad-v\d+$/.test(cacheNameA)) failures.push(`asset cache name: invalid ${cacheNameA}`);
  if (cacheNameA === cacheNameB) failures.push('asset cache name: unchanged for different content');
  if (failures.length) {
    console.error('Repository hygiene self-test failed:');
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
  }
  console.log('Repository hygiene self-test: OK');
}

if (process.argv.includes('--self-test')) {
  runSelfTest();
  process.exit(0);
}

const problems = [];
if (!existsSync('.gitattributes')) {
  problems.push('.gitattributes: missing line-ending/binary attribute policy');
} else {
  const attrs = readFileSync('.gitattributes', 'utf8');
  for (const required of ['* text=auto eol=lf', '*.png binary', '*.pdf binary', '*.ico binary']) {
    if (!attrs.split(/\r?\n/).includes(required)) problems.push(`.gitattributes: missing ${required}`);
  }
}

if (!existsSync('.editorconfig')) {
  problems.push('.editorconfig: missing editor formatting policy');
} else {
  const editorconfig = readFileSync('.editorconfig', 'utf8');
  for (const required of [
    'root = true',
    '[*]',
    'charset = utf-8',
    'end_of_line = lf',
    'insert_final_newline = true',
    'trim_trailing_whitespace = true',
    'indent_style = space',
    'indent_size = 2',
  ]) {
    if (!editorconfig.split(/\r?\n/).includes(required)) problems.push(`.editorconfig: missing ${required}`);
  }
}

if (!existsSync('.github/workflows/ci.yml')) {
  problems.push('.github/workflows/ci.yml: missing CI workflow');
} else {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  if (!yamlHasTopLevelKey(ci, 'name')) problems.push('.github/workflows/ci.yml: missing workflow name');
  if (!yamlHasTopLevelKey(ci, 'on')) problems.push('.github/workflows/ci.yml: missing triggers');
  for (const required of [
    '^\\s+push:\\s*$',
    '^\\s+pull_request:\\s*$',
    '^\\s+workflow_dispatch:\\s*$',
    '^permissions:\\s*$',
    '^\\s+contents:\\s+read\\s*$',
    '^concurrency:\\s*$',
    '^\\s+test:\\s*$',
    '^\\s+name:\\s+test\\s*$',
    '^\\s+runs-on:\\s+ubuntu-latest\\s*$',
    '^\\s+timeout-minutes:\\s+15\\s*$',
    '^\\s+uses:\\s+actions/checkout@v4\\s*$',
    '^\\s+uses:\\s+actions/setup-node@v4\\s*$',
    '^\\s+node-version:\\s+20\\s*$',
    '^\\s+cache:\\s+npm\\s*$',
    '^\\s+run:\\s+npm ci\\s*$',
    '^\\s+run:\\s+npm run ci\\s*$',
  ]) {
    if (!yamlHasLine(ci, required)) problems.push(`.github/workflows/ci.yml: missing required pattern ${required}`);
  }
}

if (!existsSync('.github/dependabot.yml')) {
  problems.push('.github/dependabot.yml: missing dependency update workflow');
} else {
  const dependabot = readFileSync('.github/dependabot.yml', 'utf8');
  for (const required of [
    '^version:\\s+2\\s*$',
    '^updates:\\s*$',
    '^\\s+-\\s+package-ecosystem:\\s+"npm"\\s*$',
    '^\\s+-\\s+package-ecosystem:\\s+"github-actions"\\s*$',
    '^\\s+directory:\\s+"/"\\s*$',
    '^\\s+interval:\\s+"weekly"\\s*$',
    '^\\s+day:\\s+"monday"\\s*$',
    '^\\s+timezone:\\s+"Asia/Tokyo"\\s*$',
    '^\\s+open-pull-requests-limit:\\s+5\\s*$',
    '^\\s+-\\s+"dependencies"\\s*$',
  ]) {
    if (!yamlHasLine(dependabot, required)) problems.push(`.github/dependabot.yml: missing required pattern ${required}`);
  }
}

if (!existsSync('.github/workflows/auto-merge.yml')) {
  problems.push('.github/workflows/auto-merge.yml: missing auto-merge workflow');
} else {
  const autoMerge = readFileSync('.github/workflows/auto-merge.yml', 'utf8');
  for (const required of [
    '^name:\\s+Auto-merge\\s*$',
    '^\\s+pull_request:\\s*$',
    '^\\s+types:\\s+\\[opened, reopened, synchronize, ready_for_review\\]\\s*$',
    '^permissions:\\s*$',
    '^\\s+contents:\\s+write\\s*$',
    '^\\s+pull-requests:\\s+write\\s*$',
    '^concurrency:\\s*$',
    '^\\s+group:\\s+auto-merge-\\$\\{\\{\\s+github\\.event\\.pull_request\\.number\\s+\\|\\|\\s+github\\.ref\\s+\\}\\}\\s*$',
    '^\\s+cancel-in-progress:\\s+true\\s*$',
    '^\\s+enable-auto-merge:\\s*$',
    '^\\s+runs-on:\\s+ubuntu-latest\\s*$',
    '^\\s+timeout-minutes:\\s+5\\s*$',
    "^\\s+if:\\s+\\$\\{\\{\\s+github\\.actor\\s+==\\s+'dependabot\\[bot\\]'\\s+&&\\s+!github\\.event\\.pull_request\\.draft\\s+\\}\\}\\s*$",
    '^\\s+GH_TOKEN:\\s+\\$\\{\\{\\s+secrets\\.GITHUB_TOKEN\\s+\\}\\}\\s*$',
    '^\\s+PR_URL:\\s+\\$\\{\\{\\s+github\\.event\\.pull_request\\.html_url\\s+\\}\\}\\s*$',
    '^\\s+run:\\s+gh pr merge --auto --squash "\\$PR_URL"\\s*$',
  ]) {
    if (!yamlHasLine(autoMerge, required)) problems.push(`.github/workflows/auto-merge.yml: missing required pattern ${required}`);
  }
}

if (!existsSync('.github/workflows/codeql.yml')) {
  problems.push('.github/workflows/codeql.yml: missing CodeQL workflow');
} else {
  const codeql = readFileSync('.github/workflows/codeql.yml', 'utf8');
  for (const required of [
    '^name:\\s+CodeQL\\s*$',
    '^\\s+push:\\s*$',
    '^\\s+pull_request:\\s*$',
    '^\\s+schedule:\\s*$',
    '^\\s+-\\s+cron:\\s+"37 18 \\* \\* 1"\\s*$',
    '^\\s+workflow_dispatch:\\s*$',
    '^permissions:\\s*$',
    '^\\s+contents:\\s+read\\s*$',
    '^concurrency:\\s*$',
    '^\\s+analyze:\\s*$',
    '^\\s+name:\\s+Analyze JavaScript\\s*$',
    '^\\s+runs-on:\\s+ubuntu-latest\\s*$',
    '^\\s+timeout-minutes:\\s+20\\s*$',
    '^\\s+actions:\\s+read\\s*$',
    '^\\s+security-events:\\s+write\\s*$',
    '^\\s+uses:\\s+actions/checkout@v4\\s*$',
    '^\\s+uses:\\s+github/codeql-action/init@v4\\s*$',
    '^\\s+languages:\\s+javascript-typescript\\s*$',
    '^\\s+queries:\\s+security-extended,security-and-quality\\s*$',
    '^\\s+uses:\\s+github/codeql-action/analyze@v4\\s*$',
  ]) {
    if (!yamlHasLine(codeql, required)) problems.push(`.github/workflows/codeql.yml: missing required pattern ${required}`);
  }
}

if (!existsSync('.github/workflows/dependency-review.yml')) {
  problems.push('.github/workflows/dependency-review.yml: missing Dependency Review workflow');
} else {
  const dependencyReview = readFileSync('.github/workflows/dependency-review.yml', 'utf8');
  for (const required of [
    '^name:\\s+Dependency Review\\s*$',
    '^\\s+pull_request:\\s*$',
    '^\\s+workflow_dispatch:\\s*$',
    '^permissions:\\s*$',
    '^\\s+contents:\\s+read\\s*$',
    '^concurrency:\\s*$',
    '^\\s+group:\\s+dependency-review-\\$\\{\\{\\s+github\\.event\\.pull_request\\.number\\s+\\|\\|\\s+github\\.ref\\s+\\}\\}\\s*$',
    '^\\s+cancel-in-progress:\\s+true\\s*$',
    '^\\s+dependency-review:\\s*$',
    '^\\s+name:\\s+dependency review\\s*$',
    '^\\s+runs-on:\\s+ubuntu-latest\\s*$',
    '^\\s+timeout-minutes:\\s+10\\s*$',
    '^\\s+uses:\\s+actions/checkout@v6\\s*$',
    '^\\s+uses:\\s+actions/dependency-review-action@v5\\s*$',
    '^\\s+fail-on-severity:\\s+moderate\\s*$',
    '^\\s+fail-on-scopes:\\s+runtime, development\\s*$',
    '^\\s+license-check:\\s+true\\s*$',
    '^\\s+vulnerability-check:\\s+true\\s*$',
    '^\\s+allow-licenses:\\s+Apache-2\\.0, MIT\\s*$',
    '^\\s+comment-summary-in-pr:\\s+never\\s*$',
  ]) {
    if (!yamlHasLine(dependencyReview, required)) problems.push(`.github/workflows/dependency-review.yml: missing required pattern ${required}`);
  }
}

if (!existsSync('.github/workflows/public-smoke.yml')) {
  problems.push('.github/workflows/public-smoke.yml: missing public smoke workflow');
} else {
  const publicSmoke = readFileSync('.github/workflows/public-smoke.yml', 'utf8');
  for (const required of [
    '^name:\\s+Public Smoke\\s*$',
    '^\\s+schedule:\\s*$',
    '^\\s+-\\s+cron:\\s+"23 19 \\* \\* \\*"\\s*$',
    '^\\s+workflow_dispatch:\\s*$',
    '^permissions:\\s*$',
    '^\\s+contents:\\s+read\\s*$',
    '^concurrency:\\s*$',
    '^\\s+group:\\s+public-smoke-\\$\\{\\{\\s+github\\.workflow\\s+\\}\\}\\s*$',
    '^\\s+cancel-in-progress:\\s+true\\s*$',
    '^\\s+public-smoke:\\s*$',
    '^\\s+name:\\s+public URL smoke\\s*$',
    '^\\s+runs-on:\\s+ubuntu-latest\\s*$',
    '^\\s+timeout-minutes:\\s+8\\s*$',
    '^\\s+PUBLIC_URL:\\s+https://machaniconico\\.github\\.io/simple-cad/\\s*$',
  ]) {
    if (!yamlHasLine(publicSmoke, required)) problems.push(`.github/workflows/public-smoke.yml: missing required pattern ${required}`);
  }
  for (const required of [
    '<title>SimpleCAD</title>',
    'manifest.webmanifest',
    'sw.js',
    '"name": "SimpleCAD"',
    '"start_url": "./index.html"',
    'simplecad-v',
    'Contact: https://github.com/machaniconico/simple-cad/security/advisories/new',
    'curl --fail --location --silent --show-error --retry 3',
  ]) {
    if (!publicSmoke.includes(required)) problems.push(`.github/workflows/public-smoke.yml: missing ${required}`);
  }
}

if (!existsSync('.github/ISSUE_TEMPLATE/config.yml')) {
  problems.push('.github/ISSUE_TEMPLATE/config.yml: missing issue template config');
} else {
  const issueConfig = readFileSync('.github/ISSUE_TEMPLATE/config.yml', 'utf8');
  for (const required of [
    '^blank_issues_enabled:\\s+false\\s*$',
    '^\\s+-\\s+name:\\s+Usage and support\\s*$',
    '^\\s+url:\\s+https://github\\.com/machaniconico/simple-cad/blob/main/SUPPORT\\.md\\s*$',
    '^\\s+about:\\s+Review support routes before opening a public issue\\.\\s*$',
    '^\\s+-\\s+name:\\s+Security vulnerability\\s*$',
    '^\\s+url:\\s+https://github\\.com/machaniconico/simple-cad/security/advisories/new\\s*$',
    '^\\s+about:\\s+Report vulnerabilities privately instead of opening a public issue\\.\\s*$',
  ]) {
    if (!yamlHasLine(issueConfig, required)) problems.push(`.github/ISSUE_TEMPLATE/config.yml: missing required pattern ${required}`);
  }
}

for (const [file, label, title, requiredTexts] of [
  [
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    'bug',
    '"\\[Bug\\]: "',
    ['Steps to reproduce', 'Expected behavior', 'Actual behavior', 'Browser and OS', 'confidential drawing data'],
  ],
  [
    '.github/ISSUE_TEMPLATE/feature_request.yml',
    'enhancement',
    '"\\[Feature\\]: "',
    ['Problem or workflow', 'Proposed improvement', 'Acceptance criteria', 'user outcome'],
  ],
]) {
  if (!existsSync(file)) {
    problems.push(`${file}: missing issue template`);
  } else {
    const template = readFileSync(file, 'utf8');
    for (const required of [
      '^name:\\s+.+$',
      '^description:\\s+.+$',
      `^title:\\s+${title}\\s*$`,
      '^labels:\\s*$',
      `^\\s+-\\s+${label}\\s*$`,
      '^body:\\s*$',
    ]) {
      if (!yamlHasLine(template, required)) problems.push(`${file}: missing required pattern ${required}`);
    }
    for (const text of requiredTexts) {
      if (!template.includes(text)) problems.push(`${file}: missing ${text}`);
    }
  }
}

if (!existsSync('.github/pull_request_template.md')) {
  problems.push('.github/pull_request_template.md: missing PR template');
} else {
  const prTemplate = readFileSync('.github/pull_request_template.md', 'utf8');
  for (const required of [
    '## Summary',
    '## Verification',
    '- [ ] `npm run ci`',
    '## Review checklist',
    'CODEOWNERS review is expected',
    'Privacy-sensitive drawing data is not committed.',
    'Service Worker cache name stay in sync',
    'License metadata stays explicit',
    'Third-party notices stay in sync',
  ]) {
    if (!prTemplate.includes(required)) problems.push(`.github/pull_request_template.md: missing ${required}`);
  }
}

if (!existsSync('.github/CODEOWNERS')) {
  problems.push('.github/CODEOWNERS: missing review ownership map');
} else {
  const codeowners = readFileSync('.github/CODEOWNERS', 'utf8');
  for (const required of [
    '* @machaniconico',
    '/.github/ @machaniconico',
    '/index.html @machaniconico',
    '/sw.js @machaniconico',
    '/test/ @machaniconico',
    '/README.md @machaniconico',
    '/LICENSE @machaniconico',
    '/THIRD_PARTY_NOTICES.md @machaniconico',
  ]) {
    if (!codeowners.split(/\r?\n/).includes(required)) problems.push(`.github/CODEOWNERS: missing ${required}`);
  }
}

if (!existsSync('CONTRIBUTING.md')) {
  problems.push('CONTRIBUTING.md: missing contributor workflow');
} else {
  const contributing = readFileSync('CONTRIBUTING.md', 'utf8');
  for (const required of [
    '# Contributing',
    'Node.js 20 or newer',
    '`npm ci`',
    '`npm run ci`',
    'CODEOWNERS review',
    'BRANCH_PROTECTION.md',
    'private drawings',
    'Service Worker cache name',
    'README.md',
    'CHANGELOG.md',
    'SUPPORT.md',
    'SECURITY.md',
    'PRIVACY.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'UNLICENSED',
    '.well-known/security.txt',
    'GitHub private vulnerability reporting',
  ]) {
    if (!contributing.includes(required)) problems.push(`CONTRIBUTING.md: missing ${required}`);
  }
}

if (!existsSync('BRANCH_PROTECTION.md')) {
  problems.push('BRANCH_PROTECTION.md: missing branch protection guide');
} else {
  const branchProtection = readFileSync('BRANCH_PROTECTION.md', 'utf8');
  for (const required of [
    '# Branch Protection',
    'Require pull requests before merging into `main`',
    'Require at least one approving review',
    'Require CODEOWNERS review',
    'Dismiss stale approvals',
    'Require conversation resolution',
    'Do not allow force pushes or branch deletion on `main`',
    'Apply the rule to administrators',
    '`test`',
    '`dependency review`',
    '`Analyze JavaScript`',
    'Dependabot Auto-Merge',
    'Branch protection must still require the checks above',
    'Run the Public Smoke workflow manually',
  ]) {
    if (!branchProtection.includes(required)) problems.push(`BRANCH_PROTECTION.md: missing ${required}`);
  }
}

if (!existsSync('SECURITY.md')) {
  problems.push('SECURITY.md: missing security policy');
} else {
  const security = readFileSync('SECURITY.md', 'utf8');
  for (const required of [
    '# Security Policy',
    '## Supported Version',
    '## Reporting a Vulnerability',
    'GitHub private vulnerability reporting',
    'Dependency Review',
    'Do not submit live credentials',
    'Service Worker cache poisoning',
    '.well-known/security.txt',
    '## Response Expectations',
    'within 7 days',
  ]) {
    if (!security.includes(required)) problems.push(`SECURITY.md: missing ${required}`);
  }
}

if (!existsSync('SUPPORT.md')) {
  problems.push('SUPPORT.md: missing support policy');
} else {
  const support = readFileSync('SUPPORT.md', 'utf8');
  for (const required of [
    '# Support',
    'Bug Reports',
    'Feature Requests',
    'GitHub private vulnerability reporting',
    'PRIVACY.md',
    'SECURITY.md',
    'RELEASE.md',
    'CHANGELOG.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'best-effort',
    'service-level agreement',
  ]) {
    if (!support.includes(required)) problems.push(`SUPPORT.md: missing ${required}`);
  }
}

if (!existsSync('CHANGELOG.md')) {
  problems.push('CHANGELOG.md: missing changelog');
} else {
  const changelog = readFileSync('CHANGELOG.md', 'utf8');
  for (const required of [
    '# Changelog',
    '## Unreleased',
    'user-visible changes',
    'release operation updates',
    'Compatibility Notes',
    'versioned heading',
  ]) {
    if (!changelog.includes(required)) problems.push(`CHANGELOG.md: missing ${required}`);
  }
}

if (!existsSync('LICENSE')) {
  problems.push('LICENSE: missing explicit license notice');
} else {
  const license = readFileSync('LICENSE', 'utf8');
  for (const required of [
    'All Rights Reserved',
    'Copyright (c) 2026 machaniconico',
    'SimpleCAD is not distributed under an open-source license',
    'No permission is granted',
    'Third-party dependencies remain governed by their own license terms',
    'THIRD_PARTY_NOTICES.md',
  ]) {
    if (!license.includes(required)) problems.push(`LICENSE: missing ${required}`);
  }
}

if (!existsSync('THIRD_PARTY_NOTICES.md')) {
  problems.push('THIRD_PARTY_NOTICES.md: missing third-party notices');
} else {
  const notices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8');
  for (const required of [
    '# Third-Party Notices',
    'does not bundle npm runtime dependencies',
    'package-lock.json',
    '| fsevents | 2.3.2 | MIT |',
    '| playwright | 1.61.0 | Apache-2.0 |',
    '| playwright-core | 1.61.0 | Apache-2.0 |',
    'node test/thirdpartycheck.mjs',
  ]) {
    if (!notices.includes(required)) problems.push(`THIRD_PARTY_NOTICES.md: missing ${required}`);
  }
}

if (!existsSync('.well-known/security.txt')) {
  problems.push('.well-known/security.txt: missing vulnerability disclosure contact file');
} else {
  const securityTxt = readFileSync('.well-known/security.txt', 'utf8');
  const requiredSecurityTxtLines = [
    `Contact: ${SECURITY_ADVISORY_URL}`,
    `Policy: ${SECURITY_POLICY_URL}`,
    'Preferred-Languages: ja, en',
    `Canonical: ${PUBLIC_URL}.well-known/security.txt`,
  ];
  for (const required of requiredSecurityTxtLines) {
    if (!securityTxt.split(/\r?\n/).includes(required)) problems.push(`.well-known/security.txt: missing ${required}`);
  }
  const expiresLine = securityTxt.split(/\r?\n/).find(line => line.startsWith('Expires: ')) || '';
  const expires = Date.parse(expiresLine.replace(/^Expires:\s*/, ''));
  if (!Number.isFinite(expires)) {
    problems.push('.well-known/security.txt: missing valid Expires timestamp');
  } else if (expires <= Date.now()) {
    problems.push('.well-known/security.txt: Expires timestamp is in the past');
  }
}

if (!existsSync('PRIVACY.md')) {
  problems.push('PRIVACY.md: missing privacy policy');
} else {
  const privacy = readFileSync('PRIVACY.md', 'utf8');
  for (const required of [
    '# Privacy Policy',
    'static browser app',
    'localStorage',
    'Service Worker cache',
    'known app shell assets',
    'does not include analytics',
    'does not include analytics, advertising trackers, telemetry beacons',
    'Content Security Policy',
    'clearing the site data',
    'SECURITY.md',
  ]) {
    if (!privacy.includes(required)) problems.push(`PRIVACY.md: missing ${required}`);
  }
}

if (!existsSync('robots.txt')) {
  problems.push('robots.txt: missing crawler policy');
} else {
  const robots = readFileSync('robots.txt', 'utf8');
  for (const required of [
    'User-agent: *',
    'Allow: /simple-cad/',
    `Sitemap: ${PUBLIC_URL}sitemap.xml`,
  ]) {
    if (!robots.split(/\r?\n/).includes(required)) problems.push(`robots.txt: missing ${required}`);
  }
}

if (!existsSync('sitemap.xml')) {
  problems.push('sitemap.xml: missing public sitemap');
} else {
  const sitemap = readFileSync('sitemap.xml', 'utf8');
  for (const required of [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `    <loc>${PUBLIC_URL}</loc>`,
    '</urlset>',
  ]) {
    if (!sitemap.split(/\r?\n/).includes(required)) problems.push(`sitemap.xml: missing ${required}`);
  }
}

if (!existsSync('package.json')) {
  problems.push('package.json: missing npm project metadata');
} else {
  let pkg = null;
  try {
    pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  } catch {
    pkg = null;
  }
  if (pkg) {
    if (pkg.name !== 'simple-cad') problems.push(`package.json: expected name simple-cad, got ${pkg.name}`);
    if (pkg.version !== '1.0.0') problems.push(`package.json: expected version 1.0.0, got ${pkg.version}`);
    if (pkg.private !== true) problems.push('package.json: project must stay private');
    if (pkg.license !== 'UNLICENSED') problems.push(`package.json: expected license UNLICENSED, got ${pkg.license}`);
    if (pkg.description !== 'スマホ対応・依存なしのブラウザ2D CAD') problems.push('package.json: description must match public app description');
    if (pkg.homepage !== PUBLIC_URL) problems.push(`package.json: homepage must be ${PUBLIC_URL}`);
    if (pkg.engines?.node !== '>=20') problems.push('package.json: engines.node must match CI Node baseline >=20');
    for (const [name, command] of [
      ['ci', 'npm test && npm run check'],
      ['release:check', 'npm run ci'],
      ['check', 'node test/checkrepo.mjs --self-test && node test/checkrepo.mjs && node test/thirdpartycheck.mjs && node test/docscheck.mjs && node test/sizecheck.mjs'],
      ['pretest', 'node test/playwright-cli.mjs install chromium'],
      ['test', 'npm run test:functional && npm run test:acceptance && npm run test:pwa && npm run test:pdf && npm run test:sw && npm run test:a11y && npm run test:visual'],
      ['test:functional', 'node test/verify.mjs'],
      ['test:acceptance', 'node test/acceptance/layer-style.mjs && node test/acceptance/line-types.mjs && node test/acceptance/data-safety.mjs'],
      ['test:pwa', 'node test/pwacheck.mjs'],
      ['test:pdf', 'node test/pdfcheck.mjs'],
      ['test:sw', 'node test/swunit.mjs'],
      ['test:a11y', 'node test/a11ycheck.mjs'],
      ['test:visual', 'node test/visualcheck.mjs'],
    ]) {
      if (pkg.scripts?.[name] !== command) problems.push(`package.json: scripts.${name} must be ${command}`);
    }
    if (!pkg.devDependencies?.playwright) problems.push('package.json: missing Playwright dev dependency');
  }
}

if (!existsSync('package-lock.json')) {
  problems.push('package-lock.json: missing locked dependency graph');
} else {
  let lock = null;
  try {
    lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  } catch {
    lock = null;
  }
  const rootPackage = lock?.packages?.[''];
  if (rootPackage) {
    if (rootPackage.name !== 'simple-cad') problems.push(`package-lock.json root: expected name simple-cad, got ${rootPackage.name}`);
    if (rootPackage.version !== '1.0.0') problems.push(`package-lock.json root: expected version 1.0.0, got ${rootPackage.version}`);
    if (rootPackage.license !== 'UNLICENSED') problems.push(`package-lock.json root: expected license UNLICENSED, got ${rootPackage.license}`);
    if (rootPackage.engines?.node !== '>=20') problems.push('package-lock.json root: engines.node must match package.json');
    if (rootPackage.devDependencies?.playwright !== '^1.61.0') problems.push('package-lock.json root: Playwright dev dependency must match package.json');
  } else {
    problems.push('package-lock.json: missing root package entry');
  }
}

if (!existsSync('README.md')) {
  problems.push('README.md: missing project documentation');
} else {
  const readme = readFileSync('README.md', 'utf8');
  if (!readme.includes('CONTRIBUTING.md')) problems.push('README.md: missing CONTRIBUTING.md link');
  if (!readme.includes('BRANCH_PROTECTION.md')) problems.push('README.md: missing BRANCH_PROTECTION.md link');
  if (!readme.includes('CHANGELOG.md')) problems.push('README.md: missing CHANGELOG.md link');
  if (!readme.includes('SUPPORT.md')) problems.push('README.md: missing SUPPORT.md link');
  if (!readme.includes('[LICENSE](LICENSE)')) problems.push('README.md: missing LICENSE link');
  if (!readme.includes('[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)')) problems.push('README.md: missing THIRD_PARTY_NOTICES.md link');
  if (!readme.includes('CODEOWNERS')) problems.push('README.md: missing CODEOWNERS review ownership note');
  if (!readme.includes('Dependency Review')) problems.push('README.md: missing Dependency Review note');
  if (!readme.includes('Public Smoke')) problems.push('README.md: missing Public Smoke note');
  for (const command of ['npm run ci', 'npm run release:check', 'npm test', 'node test/pdfcheck.mjs']) {
    if (!markdownCommandLine(readme, command)) problems.push(`README.md: missing validation command ${command}`);
  }
  for (const item of [
  { command: 'node test/verify.mjs', count: 772 },
    { command: 'node test/pwacheck.mjs', count: 31 },
    { command: 'node test/swunit.mjs', count: 44 },
    { command: 'node test/a11ycheck.mjs', count: 19 },
    { command: 'node test/visualcheck.mjs', count: 24 },
    { command: 'node test/thirdpartycheck.mjs', count: 3 },
    { command: 'node test/docscheck.mjs', count: 21 },
    { command: 'node test/sizecheck.mjs', count: 16 },
  ]) {
    const line = markdownCommandLine(readme, item.command);
    if (!line) {
      problems.push(`README.md: missing validation command ${item.command}`);
    } else if (!new RegExp(`#.*\\b${item.count}\\b`).test(line)) {
      problems.push(`README.md: ${item.command} must document ${item.count} checks`);
    }
  }
}

for (const file of repoFiles().filter(isTextFile)) {
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    if (/[ \t]+$/.test(line)) problems.push(`${file}:${i + 1}: trailing whitespace`);
    if (hasConflictMarker(line)) problems.push(`${file}:${i + 1}: merge conflict marker`);
  }
  if (bytes.length && bytes[bytes.length - 1] !== 0x0a) problems.push(`${file}: missing final newline`);
  if (isJsonLike(file)) {
    try {
      JSON.parse(text);
    } catch (error) {
      problems.push(`${file}: invalid JSON (${error.message})`);
    }
  }
}

if (existsSync('manifest.webmanifest')) {
  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync('manifest.webmanifest', 'utf8'));
  } catch {
    manifest = null;
  }
  if (manifest) {
    if (!manifest.start_url) {
      problems.push('manifest.webmanifest start_url: missing');
    } else {
      checkLocalAsset(manifest.start_url, 'manifest.webmanifest start_url');
    }
    if (manifest.lang !== 'ja') problems.push(`manifest.webmanifest lang: expected ja, got ${manifest.lang}`);
    if (manifest.display !== 'standalone') problems.push(`manifest.webmanifest display: expected standalone, got ${manifest.display}`);
    if (!/^#[0-9a-f]{6}$/i.test(manifest.theme_color || '')) problems.push(`manifest.webmanifest theme_color: expected #RRGGBB, got ${manifest.theme_color}`);
    if (!/^#[0-9a-f]{6}$/i.test(manifest.background_color || '')) problems.push(`manifest.webmanifest background_color: expected #RRGGBB, got ${manifest.background_color}`);
    if (!manifest.scope || !isLocalReference(manifest.scope)) {
      problems.push(`manifest.webmanifest scope: non-local or missing scope (${manifest.scope})`);
    } else if (manifest.start_url && !isManifestStartWithinScope(manifest.start_url, manifest.scope)) {
      problems.push(`manifest.webmanifest scope: start_url ${manifest.start_url} is outside scope ${manifest.scope}`);
    }

    const iconFiles = [];
    let hasMaskableIcon = false;
    for (const icon of manifest.icons || []) {
      const file = checkLocalAsset(icon.src, 'manifest.webmanifest icons');
      if (file) iconFiles.push(file);
      if (String(icon.purpose || '').split(/\s+/).includes('maskable')) hasMaskableIcon = true;
      if (file && icon.type === 'image/png' && /^\d+x\d+$/.test(icon.sizes || '')) {
        const [w, h] = icon.sizes.split('x').map(Number);
        const info = pngInfo(file);
        if (!info) {
          problems.push(`manifest.webmanifest icons: ${file} is not a PNG`);
        } else if (info.width !== w || info.height !== h) {
          problems.push(`manifest.webmanifest icons: ${file} is ${info.width}x${info.height}, expected ${icon.sizes}`);
        }
      }
    }
    if (!hasMaskableIcon) problems.push('manifest.webmanifest icons: missing maskable icon purpose');

    if (existsSync('index.html')) {
      const html = readFileSync('index.html', 'utf8');
      const htmlRoot = htmlTagWithAttr(html, 'html', 'lang', 'ja');
      if (!htmlRoot) problems.push('index.html head: html lang must be ja');
      if (!htmlTagWithAttr(html, 'meta', 'charset', 'UTF-8')) problems.push('index.html head: missing UTF-8 charset');
      const viewport = htmlMetaContent(html, 'name', 'viewport');
      for (const token of ['width=device-width', 'initial-scale=1.0', 'viewport-fit=cover']) {
        if (!viewport.split(/\s*,\s*/).includes(token)) problems.push(`index.html head: viewport missing ${token}`);
      }
      const viewportValues = commaSeparatedKeyValues(viewport);
      if (viewportValues.get('user-scalable') === 'no') problems.push('index.html head: viewport must not disable user scaling');
      const maximumScale = Number(viewportValues.get('maximum-scale'));
      if (Number.isFinite(maximumScale) && maximumScale < 2) problems.push('index.html head: viewport maximum-scale must not restrict zoom below 2');
      const description = htmlMetaContent(html, 'name', 'description');
      if (description !== manifest.description) problems.push('index.html head: description must match manifest description');
      if (description.length < 12 || description.length > 120) problems.push('index.html head: description should be 12-120 characters');
      if (htmlMetaContent(html, 'name', 'application-name') !== 'SimpleCAD') problems.push('index.html head: application-name must be SimpleCAD');
      let packageVersion = '';
      try {
        packageVersion = JSON.parse(readFileSync('package.json', 'utf8')).version || '';
      } catch {}
      for (const [name, expected] of [
        ['APP_NAME', 'SimpleCAD'],
        ['APP_VERSION', packageVersion],
        ['APP_PUBLIC_URL', PUBLIC_URL],
        ['APP_SUPPORT_URL', 'https://github.com/machaniconico/simple-cad/blob/main/SUPPORT.md'],
        ['APP_SECURITY_URL', SECURITY_ADVISORY_URL],
      ]) {
        const actual = jsConstString(html, name);
        if (actual !== expected) problems.push(`index.html app metadata: ${name} expected ${expected}, got ${actual}`);
      }
      for (const required of [
        'id="supportInfo"',
        'id="appVersion">1.0.0</b>',
        'id="copySupportInfo"',
        'id="supportDiagnosticsText"',
        'SUPPORT.md',
        'GitHub private vulnerability reporting',
        'appInfo: appSupportInfo',
        'supportDiagnostics: appSupportDiagnostics',
        'supportDiagnosticsText: appSupportDiagnosticsText',
        'syncSupportDiagnosticsUI',
        '欄から手動コピーできます',
        'Drawing data included: no',
      ]) {
        if (!html.includes(required)) problems.push(`index.html support metadata: missing ${required}`);
      }
      const colorScheme = htmlMetaContent(html, 'name', 'color-scheme').split(/\s+/).filter(Boolean);
      // UI は暗色固定(用紙の白はキャンバス描画のみ)。light を混ぜるとフォーム部品やスクロールバーが白く浮く
      if (colorScheme.join(' ') !== 'dark') problems.push('index.html head: color-scheme must be dark');
      const title = htmlTitle(html);
      if (title !== manifest.name) problems.push('index.html head: title must match manifest name');
      if (!htmlRelLinkWithHref(html, 'canonical', PUBLIC_URL)) problems.push(`index.html head: canonical link must be ${PUBLIC_URL}`);
      const sitemapLink = htmlRelLinkWithHref(html, 'sitemap', 'sitemap.xml');
      if (!sitemapLink || sitemapLink.type !== 'application/xml') problems.push('index.html head: sitemap link must point to sitemap.xml with application/xml type');
      for (const [attr, key, expected] of [
        ['property', 'og:type', 'website'],
        ['property', 'og:site_name', 'SimpleCAD'],
        ['property', 'og:title', title],
        ['property', 'og:description', description],
        ['property', 'og:url', PUBLIC_URL],
        ['property', 'og:image', PUBLIC_IMAGE_URL],
        ['name', 'twitter:card', 'summary'],
        ['name', 'twitter:title', title],
        ['name', 'twitter:description', description],
        ['name', 'twitter:image', PUBLIC_IMAGE_URL],
      ]) {
        const actual = htmlMetaContent(html, attr, key);
        if (actual !== expected) problems.push(`index.html head: ${key} expected ${expected}, got ${actual}`);
      }
      const themeColor = htmlMetaContent(html, 'name', 'theme-color');
      if (themeColor !== manifest.theme_color) problems.push(`index.html head: theme-color ${themeColor} does not match manifest ${manifest.theme_color}`);
      if (htmlMetaContent(html, 'name', 'referrer') !== 'no-referrer') problems.push('index.html head: referrer must be no-referrer');
      if (htmlMetaContent(html, 'name', 'apple-mobile-web-app-capable') !== 'yes') problems.push('index.html head: apple-mobile-web-app-capable must be yes');
      if (htmlMetaContent(html, 'name', 'apple-mobile-web-app-status-bar-style') !== 'black-translucent') problems.push('index.html head: apple-mobile-web-app-status-bar-style must be black-translucent');
      if (htmlMetaContent(html, 'name', 'apple-mobile-web-app-title') !== 'SimpleCAD') problems.push('index.html head: apple-mobile-web-app-title must be SimpleCAD');
      const csp = parseCsp(htmlMetaContent(html, 'http-equiv', 'Content-Security-Policy'));
      const requiredCsp = new Map([
        ['default-src', ["'self'"]],
        ['script-src', ["'self'", "'unsafe-inline'"]],
        ['style-src', ["'self'", "'unsafe-inline'"]],
        ['img-src', ["'self'", 'data:', 'blob:']],
        ['connect-src', ["'self'"]],
        ['worker-src', ["'self'"]],
        ['manifest-src', ["'self'"]],
        ['object-src', ["'none'"]],
        ['base-uri', ["'none'"]],
        ['form-action', ["'none'"]],
      ]);
      for (const [directive, values] of requiredCsp) {
        const actual = csp.get(directive) || [];
        for (const value of values) {
          if (!actual.includes(value)) problems.push(`index.html CSP: ${directive} missing ${value}`);
        }
      }
      for (const ref of htmlResourceReferences(html)) {
        if (!isLocalReference(ref.value)) problems.push(`index.html ${ref.tag}[${ref.attr}]: non-local resource reference (${ref.value})`);
      }
      const manifestLink = htmlRelLinkWithHref(html, 'manifest', 'manifest.webmanifest');
      if (!manifestLink) problems.push('index.html head: missing manifest.webmanifest link');
      const svgIconLink = htmlRelLinkWithHref(html, 'icon', 'icon.svg');
      if (!svgIconLink || svgIconLink.type !== 'image/svg+xml') problems.push('index.html head: missing SVG icon link type');
      const icoLink = htmlRelLinkWithHref(html, 'icon', 'simplecad.ico');
      if (!icoLink || icoLink.type !== 'image/x-icon') problems.push('index.html head: missing ICO fallback icon link type');
      if (!htmlRelLinkWithHref(html, 'apple-touch-icon', 'apple-touch-icon.png')) problems.push('index.html head: missing apple touch icon link');
      const linkAssets = htmlTags(html, 'link')
        .filter(attrs => !htmlRelList(attrs).some(rel => rel === 'canonical' || rel === 'sitemap'))
        .map(attrs => attrs.href)
        .filter(Boolean);
      const localLinks = linkAssets.map(href => checkLocalAsset(href, 'index.html link')).filter(Boolean);
      const apple = localLinks.find(file => file === 'apple-touch-icon.png');
      if (apple) {
        const info = pngInfo(apple);
        if (!info || info.width !== 180 || info.height !== 180) {
          problems.push(`index.html link: ${apple} must be a 180x180 PNG`);
        }
      }

      if (existsSync('sw.js')) {
        const sw = readFileSync('sw.js', 'utf8');
        const swAssetRefs = quotedListValues(sw, 'ASSETS');
        const assets = swAssetRefs.map(normalizeAssetPath).filter(Boolean);
        const assetSet = new Set(assets);
        const manifestStart = normalizeAssetPath(manifest.start_url);
        for (const file of ['manifest.webmanifest', manifestStart, ...iconFiles, ...localLinks].filter(Boolean)) {
          if (!assetSet.has(file) && file !== 'index.html') problems.push(`sw.js ASSETS: missing referenced asset ${file}`);
        }
        for (const asset of swAssetRefs) checkLocalAsset(asset, 'sw.js ASSETS');
        const cachePrefix = jsConstString(sw, 'CACHE_PREFIX');
        const cacheName = jsConstString(sw, 'CACHE');
        const expectedCacheName = cacheNameForAssetFiles(assets);
        if (cachePrefix !== 'simplecad-v') problems.push(`sw.js CACHE_PREFIX: expected simplecad-v, got ${cachePrefix}`);
        if (!/^simplecad-v\d+$/.test(cacheName)) problems.push(`sw.js CACHE: expected simplecad-v plus digits, got ${cacheName}`);
        if (expectedCacheName && cacheName !== expectedCacheName) {
          problems.push(`sw.js CACHE: expected ${expectedCacheName} for current ASSETS, got ${cacheName}`);
        }
      }
    }
  }
}

if (problems.length) {
  console.error('Repository hygiene check failed:');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log('Repository hygiene check: OK');
