// Third-party dependency notice checks.
import { existsSync, readFileSync } from 'node:fs';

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

function packageNameFromPath(lockPath) {
  const normalized = String(lockPath).replace(/\\/g, '/');
  const parts = normalized.split('node_modules/').filter(Boolean);
  const last = parts.length ? parts[parts.length - 1] : normalized;
  const segments = last.split('/').filter(Boolean);
  if (segments[0]?.startsWith('@')) return `${segments[0]}/${segments[1] || ''}`;
  return segments[0] || '';
}

function lockedPackages() {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  return Object.entries(lock.packages || {})
    .filter(([lockPath]) => lockPath)
    .map(([lockPath, meta]) => ({
      name: meta.name || packageNameFromPath(lockPath),
      version: String(meta.version || ''),
      license: String(meta.license || ''),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function noticeRows(source) {
  const rows = new Map();
  for (const line of String(source).split(/\r?\n/)) {
    if (!line.startsWith('|') || line.includes('---')) continue;
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
    if (cells[0] === 'Package' || cells.length < 3) continue;
    rows.set(cells[0], { version: cells[1], license: cells[2] });
  }
  return rows;
}

const noticesPath = 'THIRD_PARTY_NOTICES.md';
const notices = existsSync(noticesPath) ? readFileSync(noticesPath, 'utf8') : '';
const locked = lockedPackages();
const rows = noticeRows(notices);

const missingRows = [];
const mismatchedRows = [];
for (const pkg of locked) {
  const row = rows.get(pkg.name);
  if (!row) {
    missingRows.push(pkg.name);
    continue;
  }
  if (row.version !== pkg.version || row.license !== pkg.license) {
    mismatchedRows.push(`${pkg.name}: notice ${row.version}/${row.license}, lock ${pkg.version}/${pkg.license}`);
  }
}

const staleRows = [...rows.keys()].filter(name => !locked.some(pkg => pkg.name === name));
const missingLicenses = locked.filter(pkg => !pkg.license).map(pkg => pkg.name);

check('Third-party notice file exists and describes runtime dependency posture',
  existsSync(noticesPath) &&
  notices.includes('# Third-Party Notices') &&
  notices.includes('does not bundle npm runtime dependencies') &&
  notices.includes('package-lock.json'),
  noticesPath);
check('All locked third-party packages have licenses and matching notice rows',
  missingRows.length === 0 && mismatchedRows.length === 0 && missingLicenses.length === 0,
  JSON.stringify({ missingRows, mismatchedRows, missingLicenses }));
check('Third-party notice file has no stale package rows',
  staleRows.length === 0,
  JSON.stringify(staleRows));

console.log('\n==== SimpleCAD 第三者ライセンス検証結果 ====');
console.log(results.join('\n'));
console.log(`\n合計: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
