// Documentation link and policy-route checks.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const DOCS = [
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
  '.github/pull_request_template.md',
];
const LOCAL_REF_EXTS = new Set([
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.txt',
  '.webmanifest',
  '.xml',
  '.yaml',
  '.yml',
]);
const EXPECTED_PUBLIC_URL = 'https://machaniconico.github.io/simple-cad/';
const EXPECTED_SECURITY_ADVISORY = 'https://github.com/machaniconico/simple-cad/security/advisories/new';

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

function repoFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return new Set(out.toString('utf8').split('\0').filter(Boolean).map(file => file.replace(/\\/g, '/')));
}

function read(file) {
  return readFileSync(file, 'utf8');
}

function stripCodeFences(markdown) {
  return String(markdown).replace(/```[\s\S]*?```/g, '');
}

function markdownLinks(source) {
  const links = [];
  const cleaned = stripCodeFences(source);
  for (const match of cleaned.matchAll(/(?<!!)\[[^\]\n]+\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
    links.push(match[1]);
  }
  return links;
}

function rawUrls(source) {
  return [...String(source).matchAll(/\bhttps?:\/\/[^\s<>)"']+/g)].map(match => match[0].replace(/[.,;:]+$/, ''));
}

function slugifyHeading(heading) {
  return String(heading)
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]().,!?'"#:;/\\{}<>|]/g, '')
    .replace(/\s+/g, '-');
}

function markdownHeadingSlugs(file) {
  const slugs = new Set();
  const counts = new Map();
  for (const line of read(file).split(/\r?\n/)) {
    const match = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!match) continue;
    const base = slugifyHeading(match[1]);
    const count = counts.get(base) || 0;
    counts.set(base, count + 1);
    slugs.add(count ? `${base}-${count}` : base);
  }
  return slugs;
}

function isExternal(target) {
  return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//');
}

function splitLocalTarget(target) {
  const [pathPart, hashPart = ''] = String(target).split('#');
  return {
    pathPart: decodeURIComponent(pathPart || ''),
    hashPart: decodeURIComponent(hashPart || ''),
  };
}

function normalizeLocalPath(baseFile, target) {
  const { pathPart } = splitLocalTarget(target);
  if (!pathPart) return baseFile.replace(/\\/g, '/');
  return path.normalize(path.join(path.dirname(baseFile), pathPart)).replace(/\\/g, '/');
}

function inlineLocalFileRefs(source) {
  const refs = [];
  const cleaned = stripCodeFences(source);
  for (const match of cleaned.matchAll(/`([^`\n]+)`/g)) {
    const value = match[1].trim();
    if (/\s/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) continue;
    const ext = path.extname(value.split(/[?#]/, 1)[0]).toLowerCase();
    if (LOCAL_REF_EXTS.has(ext)) refs.push(value);
  }
  return refs;
}

const files = repoFiles();
const texts = new Map(DOCS.filter(existsSync).map(file => [file, read(file)]));
const requiredDocs = [
  ...DOCS,
  '.well-known/security.txt',
  'robots.txt',
  'sitemap.xml',
];

check('Required public documentation files exist',
  requiredDocs.every(file => existsSync(file)),
  requiredDocs.filter(file => !existsSync(file)).join(', '));

check('Top-level Markdown documents start with H1 titles',
  ['README.md', 'CONTRIBUTING.md', 'BRANCH_PROTECTION.md', 'CHANGELOG.md', 'SUPPORT.md', 'RELEASE.md', 'SECURITY.md', 'PRIVACY.md'].every(file => /^#\s+\S/m.test(texts.get(file) || '')),
  JSON.stringify(['README.md', 'CONTRIBUTING.md', 'BRANCH_PROTECTION.md', 'CHANGELOG.md', 'SUPPORT.md', 'RELEASE.md', 'SECURITY.md', 'PRIVACY.md'].filter(file => !/^#\s+\S/m.test(texts.get(file) || ''))));

const prTemplate = texts.get('.github/pull_request_template.md') || '';
check('Pull request template keeps summary, verification, and review checklist sections',
  ['## Summary', '## Verification', '## Review checklist', '`npm run ci`'].every(text => prTemplate.includes(text)),
  prTemplate);

const packageJson = JSON.parse(read('package.json'));
const readme = texts.get('README.md') || '';
check('README public URL matches package homepage',
  packageJson.homepage === EXPECTED_PUBLIC_URL && readme.includes(EXPECTED_PUBLIC_URL),
  JSON.stringify({ homepage: packageJson.homepage, expected: EXPECTED_PUBLIC_URL }));

check('README links to contribution, security, privacy, and disclosure documents',
  [
    '[SUPPORT.md](SUPPORT.md)',
    '[CONTRIBUTING.md](CONTRIBUTING.md)',
    '[BRANCH_PROTECTION.md](BRANCH_PROTECTION.md)',
    '[CHANGELOG.md](CHANGELOG.md)',
    '[RELEASE.md](RELEASE.md)',
    '[SECURITY.md](SECURITY.md)',
    '[PRIVACY.md](PRIVACY.md)',
    '[.well-known/security.txt](.well-known/security.txt)',
    '[LICENSE](LICENSE)',
    '[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)',
  ].every(link => readme.includes(link)),
  'missing one of the policy links');

const licenseText = texts.get('LICENSE') || '';
check('License metadata is explicit and matches private package status',
  packageJson.private === true &&
  packageJson.license === 'UNLICENSED' &&
  licenseText.includes('All Rights Reserved') &&
  licenseText.includes('SimpleCAD is not distributed under an open-source license') &&
  licenseText.includes('No permission is granted') &&
  licenseText.includes('THIRD_PARTY_NOTICES.md'),
  'license policy or package metadata is incomplete');

const notices = texts.get('THIRD_PARTY_NOTICES.md') || '';
check('Third-party notices document locked development dependencies',
  [
    '# Third-Party Notices',
    'does not bundle npm runtime dependencies',
    'package-lock.json',
    'fsevents',
    'playwright',
    'playwright-core',
    'Apache-2.0',
    'MIT',
  ].every(text => notices.includes(text)),
  'third-party notices are incomplete');

const security = texts.get('SECURITY.md') || '';
check('Security policy points reports to private GitHub advisory flow and security.txt',
  security.includes('GitHub private vulnerability reporting') &&
  security.includes('.well-known/security.txt') &&
  security.includes('Dependency Review') &&
  read('.well-known/security.txt').includes(`Contact: ${EXPECTED_SECURITY_ADVISORY}`),
  'security reporting route is incomplete');

const privacy = texts.get('PRIVACY.md') || '';
check('Privacy policy routes security-sensitive issues to SECURITY.md',
  privacy.includes('SECURITY.md') &&
  privacy.includes('does not include analytics') &&
  privacy.includes('Content Security Policy'),
  'privacy policy route is incomplete');

const contributing = texts.get('CONTRIBUTING.md') || '';
check('Contributing guide tells contributors to update user-facing policy docs',
  ['README.md', 'BRANCH_PROTECTION.md', 'CHANGELOG.md', 'SUPPORT.md', 'SECURITY.md', 'PRIVACY.md', 'RELEASE.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'CODEOWNERS', 'UNLICENSED', 'Dependency Review', 'npm run ci', 'npm run release:check'].every(text => contributing.includes(text)),
  'contributor guide is missing a policy or verification reference');

const branchProtection = texts.get('BRANCH_PROTECTION.md') || '';
check('Branch protection guide documents required review and status checks',
  [
    '# Branch Protection',
    'Require pull requests before merging into `main`',
    'Require CODEOWNERS review',
    'Dismiss stale approvals',
    'Require conversation resolution',
    'Do not allow force pushes or branch deletion',
    '`test`',
    '`dependency review`',
    '`Analyze JavaScript`',
    'Dependabot Auto-Merge',
    'Public Smoke workflow',
  ].every(text => branchProtection.includes(text)),
  'branch protection guide is incomplete');

const changelog = texts.get('CHANGELOG.md') || '';
check('Changelog tracks unreleased user-visible, operational, and compatibility notes',
  [
    '# Changelog',
    '## Unreleased',
    'user-visible changes',
    'release operation updates',
    'Compatibility Notes',
    'versioned heading',
  ].every(text => changelog.includes(text)),
  'changelog is missing release-note structure');

const support = texts.get('SUPPORT.md') || '';
check('Support policy routes bugs, features, security, privacy, release, and SLA expectations',
  [
    'Bug Reports',
    'Feature Requests',
    'GitHub private vulnerability reporting',
    'PRIVACY.md',
    'SECURITY.md',
    'RELEASE.md',
    'BRANCH_PROTECTION.md',
    'Public Smoke',
    'CHANGELOG.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'best-effort',
    'service-level agreement',
  ].every(text => support.includes(text)),
  'support policy is missing an operational route');

const release = texts.get('RELEASE.md') || '';
check('Release checklist documents preflight, publish, rollback, and release check command',
  ['## Preflight', '## Verification', '## Publish', '## Rollback', 'npm run release:check', 'Service Worker cache name', 'BRANCH_PROTECTION.md', 'CHANGELOG.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'CODEOWNERS', 'UNLICENSED', 'Dependency Review', 'Public Smoke'].every(text => release.includes(text)),
  'release checklist is incomplete');

const brokenMarkdownLinks = [];
const brokenAnchors = [];
for (const [file, source] of texts) {
  for (const link of markdownLinks(source)) {
    if (isExternal(link) || link.startsWith('#')) {
      if (link.startsWith('#')) {
        const anchor = splitLocalTarget(link).hashPart.toLowerCase();
        if (!markdownHeadingSlugs(file).has(anchor)) brokenAnchors.push(`${file}: ${link}`);
      }
      continue;
    }
    const normalized = normalizeLocalPath(file, link);
    if (!files.has(normalized) && !existsSync(normalized)) {
      brokenMarkdownLinks.push(`${file}: ${link}`);
      continue;
    }
    const { hashPart } = splitLocalTarget(link);
    if (hashPart && path.extname(normalized).toLowerCase() === '.md') {
      const anchor = hashPart.toLowerCase();
      if (!markdownHeadingSlugs(normalized).has(anchor)) brokenAnchors.push(`${file}: ${link}`);
    }
  }
}
check('Markdown local links resolve to repository files',
  brokenMarkdownLinks.length === 0,
  JSON.stringify(brokenMarkdownLinks));
check('Markdown heading anchors resolve when used',
  brokenAnchors.length === 0,
  JSON.stringify(brokenAnchors));

const brokenInlineRefs = [];
for (const [file, source] of texts) {
  for (const ref of inlineLocalFileRefs(source)) {
    const normalized = normalizeLocalPath(file, ref);
    if (!files.has(normalized) && !existsSync(normalized)) brokenInlineRefs.push(`${file}: ${ref}`);
  }
}
check('Inline code file references point to existing repository files',
  brokenInlineRefs.length === 0,
  JSON.stringify(brokenInlineRefs));

const insecureUrls = [];
const unexpectedHosts = [];
for (const [file, source] of texts) {
  for (const url of rawUrls(source)) {
    if (url.startsWith('http://')) insecureUrls.push(`${file}: ${url}`);
    try {
      const parsed = new URL(url);
      if (!['github.com', 'machaniconico.github.io'].includes(parsed.hostname)) unexpectedHosts.push(`${file}: ${url}`);
    } catch {
      unexpectedHosts.push(`${file}: ${url}`);
    }
  }
}
check('Documentation does not use raw http:// URLs',
  insecureUrls.length === 0,
  JSON.stringify(insecureUrls));
check('Documentation external URLs stay on the expected public hosts',
  unexpectedHosts.length === 0,
  JSON.stringify(unexpectedHosts));

const robots = read('robots.txt');
const sitemap = read('sitemap.xml');
const securityTxt = read('.well-known/security.txt');
check('robots, sitemap, and security.txt align with package homepage',
  robots.includes(`Sitemap: ${EXPECTED_PUBLIC_URL}sitemap.xml`) &&
  sitemap.includes(`<loc>${EXPECTED_PUBLIC_URL}</loc>`) &&
  securityTxt.includes(`Canonical: ${EXPECTED_PUBLIC_URL}.well-known/security.txt`),
  JSON.stringify({ robots, sitemap, securityTxt }));

const checkScript = packageJson.scripts?.check || '';
check('npm check runs repository and documentation gates',
  checkScript.includes('test/checkrepo.mjs') && checkScript.includes('test/thirdpartycheck.mjs') && checkScript.includes('test/docscheck.mjs'),
  checkScript);

console.log('\n==== SimpleCAD ドキュメント導線検証結果 ====');
console.log(results.join('\n'));
console.log(`\n合計: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
