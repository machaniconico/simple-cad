// Accessibility smoke checks for the single-file app shell.
import { chromium } from 'playwright';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const url = pathToFileURL(join(__dirname, '..', 'index.html')).href;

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

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const consoleErrors = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
page.on('dialog', d => d.dismiss().catch(() => {}));

await page.goto(url);
await page.waitForFunction(() => window.SimpleCAD && typeof window.SimpleCAD.shapeCount === 'function', null, { timeout: 5000 });

const snapshot = await page.evaluate(() => {
  const isHiddenByTree = el => {
    for (let node = el; node && node.nodeType === Node.ELEMENT_NODE; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return true;
    }
    return false;
  };
  const isVisible = el => {
    if (isHiddenByTree(el)) return false;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  };
  const textOf = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const accessibleName = el => {
    const labelledby = (el.getAttribute('aria-labelledby') || '').trim();
    if (labelledby) {
      const fromLabelledby = labelledby
        .split(/\s+/)
        .map(id => textOf(document.getElementById(id)))
        .filter(Boolean)
        .join(' ')
        .trim();
      if (fromLabelledby) return fromLabelledby;
    }
    const labels = Array.from(el.labels || []).map(label => textOf(label)).filter(Boolean).join(' ').trim();
    return (
      el.getAttribute('aria-label') ||
      labels ||
      el.getAttribute('alt') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      textOf(el) ||
      el.value ||
      ''
    ).trim();
  };
  const controls = Array.from(document.querySelectorAll('button,input,select,textarea,a[href]'))
    .filter(isVisible)
    .map(el => ({
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      type: el.getAttribute('type') || '',
      name: accessibleName(el),
      text: textOf(el).slice(0, 40),
    }));
  const duplicateIds = Object.entries(
    Array.from(document.querySelectorAll('[id]')).reduce((acc, el) => {
      acc[el.id] = (acc[el.id] || 0) + 1;
      return acc;
    }, {}),
  ).filter(([, count]) => count > 1).map(([id]) => id);
  return {
    lang: document.documentElement.lang,
    title: document.title,
    main: {
      exists: !!document.querySelector('main#main'),
      label: document.querySelector('main#main')?.getAttribute('aria-label') || '',
    },
    topbar: {
      tag: document.getElementById('topbar')?.tagName.toLowerCase() || '',
      role: document.getElementById('topbar')?.getAttribute('role') || '',
      label: document.getElementById('topbar')?.getAttribute('aria-label') || '',
    },
    tools: {
      role: document.getElementById('tools')?.getAttribute('role') || '',
      label: document.getElementById('tools')?.getAttribute('aria-label') || '',
    },
    canvas: {
      tabindex: document.getElementById('cv')?.getAttribute('tabindex') || '',
      label: document.getElementById('cv')?.getAttribute('aria-label') || '',
      describedby: document.getElementById('cv')?.getAttribute('aria-describedby') || '',
      hasDescription: !!document.getElementById(document.getElementById('cv')?.getAttribute('aria-describedby') || ''),
    },
    props: {
      role: document.getElementById('props')?.getAttribute('role') || '',
      label: document.getElementById('props')?.getAttribute('aria-label') || '',
    },
    noticeStack: {
      role: document.querySelector('.notice-stack')?.getAttribute('role') || '',
      label: document.querySelector('.notice-stack')?.getAttribute('aria-label') || '',
    },
    status: {
      role: document.getElementById('status')?.getAttribute('role') || '',
      live: document.getElementById('status')?.getAttribute('aria-live') || '',
      label: document.getElementById('status')?.getAttribute('aria-label') || '',
    },
    toast: {
      role: document.getElementById('toast')?.getAttribute('role') || '',
      live: document.getElementById('toast')?.getAttribute('aria-live') || '',
      atomic: document.getElementById('toast')?.getAttribute('aria-atomic') || '',
    },
    dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).map(el => ({
      id: el.id,
      modal: el.getAttribute('aria-modal') || '',
      hidden: el.getAttribute('aria-hidden') || '',
      labelledby: el.getAttribute('aria-labelledby') || '',
      labelText: textOf(document.getElementById(el.getAttribute('aria-labelledby') || '')),
      tabindex: el.getAttribute('tabindex') || '',
    })),
    exportButton: {
      haspopup: document.getElementById('btnExport')?.getAttribute('aria-haspopup') || '',
      expanded: document.getElementById('btnExport')?.getAttribute('aria-expanded') || '',
      controls: document.getElementById('btnExport')?.getAttribute('aria-controls') || '',
    },
    exportMenu: {
      role: document.getElementById('exportMenu')?.getAttribute('role') || '',
      hidden: document.getElementById('exportMenu')?.getAttribute('aria-hidden') || '',
    },
    controls,
    unnamedControls: controls.filter(control => !control.name),
    duplicateIds,
  };
});

check('ページはコンソールエラーなく起動する', consoleErrors.length === 0, consoleErrors.join(' | '));
check('HTML lang と title が支援技術向けに設定されている',
  snapshot.lang === 'ja' && /SimpleCAD/.test(snapshot.title),
  JSON.stringify({ lang: snapshot.lang, title: snapshot.title }));
check('作図領域は main ランドマークとして名前を持つ',
  snapshot.main.exists && snapshot.main.label === '作図エリア',
  JSON.stringify(snapshot.main));
check('主要操作バーは header 内のツールバーとして名前を持つ',
  snapshot.topbar.tag === 'header' && snapshot.topbar.role === 'toolbar' && snapshot.topbar.label === '主要操作',
  JSON.stringify(snapshot.topbar));
check('作図ツールバーは名前付き toolbar として公開される',
  snapshot.tools.role === 'toolbar' && snapshot.tools.label === '作図ツール',
  JSON.stringify(snapshot.tools));
check('キャンバスはフォーカス可能で説明へ関連付けられている',
  snapshot.canvas.tabindex === '0' &&
  snapshot.canvas.label === '作図キャンバス' &&
  snapshot.canvas.describedby === 'hint' &&
  snapshot.canvas.hasDescription === true,
  JSON.stringify(snapshot.canvas));
check('プロパティパネルは名前付き region として公開される',
  snapshot.props.role === 'region' && snapshot.props.label === 'プロパティ',
  JSON.stringify(snapshot.props));
check('重要通知スタックは名前付き region として公開される',
  snapshot.noticeStack.role === 'region' && snapshot.noticeStack.label === '重要な通知',
  JSON.stringify(snapshot.noticeStack));
check('ステータスバーとトーストは live region として公開される',
  snapshot.status.role === 'status' &&
  snapshot.status.live === 'polite' &&
  snapshot.status.label === '作図ステータス' &&
  snapshot.toast.role === 'status' &&
  snapshot.toast.live === 'polite' &&
  snapshot.toast.atomic === 'true',
  JSON.stringify({ status: snapshot.status, toast: snapshot.toast }));
check('可視の操作要素はすべてアクセシブル名を持つ',
  snapshot.unnamedControls.length === 0,
  JSON.stringify(snapshot.unnamedControls.slice(0, 10)));
check('DOM id が重複していない',
  snapshot.duplicateIds.length === 0,
  JSON.stringify(snapshot.duplicateIds));
check('ダイアログは modal/label/初期非表示/フォーカス受けを備える',
  snapshot.dialogs.length >= 3 &&
  snapshot.dialogs.every(d =>
    d.modal === 'true' &&
    d.hidden === 'true' &&
    d.labelledby &&
    d.labelText &&
    d.tabindex === '-1'),
  JSON.stringify(snapshot.dialogs));
check('書き出しメニューは展開状態をARIAで同期する初期構造を持つ',
  snapshot.exportButton.haspopup === 'menu' &&
  snapshot.exportButton.expanded === 'false' &&
  snapshot.exportButton.controls === 'exportMenu' &&
  snapshot.exportMenu.role === 'menu' &&
  snapshot.exportMenu.hidden === 'true',
  JSON.stringify({ button: snapshot.exportButton, menu: snapshot.exportMenu }));

await page.keyboard.press('Tab');
const firstTabTarget = await page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent?.trim() || '');
check('Tab移動で主要操作バーの利用可能なボタンへフォーカスできる',
  ['btnUndo', 'btnRedo', 'btnNew', 'btnFit', 'btnLayers', 'btnHelp', 'btnFull', 'btnSave', 'btnLoad', 'btnImport', 'btnImg', 'btnNet', 'btnExport'].includes(firstTabTarget),
  firstTabTarget);

await page.click('#btnHelp');
const helpOpen = await page.evaluate(() => ({
  hidden: document.getElementById('help')?.getAttribute('aria-hidden') || '',
  activeId: document.activeElement?.id || '',
}));
check('ヘルプダイアログを開くと aria-hidden が解除され閉じるボタンへフォーカスする',
  helpOpen.hidden === 'false' && helpOpen.activeId === 'helpClose',
  JSON.stringify(helpOpen));
await page.keyboard.press('Escape');
const helpClosed = await page.evaluate(() => ({
  hidden: document.getElementById('help')?.getAttribute('aria-hidden') || '',
  activeId: document.activeElement?.id || '',
}));
check('Escapeでヘルプダイアログを閉じ、呼び出し元へフォーカス復帰する',
  helpClosed.hidden === 'true' && helpClosed.activeId === 'btnHelp',
  JSON.stringify(helpClosed));

await page.click('#btnExport');
const exportOpen = await page.evaluate(() => ({
  expanded: document.getElementById('btnExport')?.getAttribute('aria-expanded') || '',
  hidden: document.getElementById('exportMenu')?.getAttribute('aria-hidden') || '',
  menuItems: Array.from(document.querySelectorAll('#exportMenu [role="menuitem"]')).map(el => (el.textContent || '').trim()),
}));
check('書き出しメニューを開くと展開状態と menuitem が公開される',
  exportOpen.expanded === 'true' &&
  exportOpen.hidden === 'false' &&
  exportOpen.menuItems.length === 5 &&
  exportOpen.menuItems.every(Boolean),
  JSON.stringify(exportOpen));
await page.keyboard.press('Escape');
const exportClosed = await page.evaluate(() => ({
  expanded: document.getElementById('btnExport')?.getAttribute('aria-expanded') || '',
  hidden: document.getElementById('exportMenu')?.getAttribute('aria-hidden') || '',
}));
check('Escapeで書き出しメニューを閉じるとARIA状態も閉じる',
  exportClosed.expanded === 'false' && exportClosed.hidden === 'true',
  JSON.stringify(exportClosed));

await page.focus('#cv');
const canvasFocus = await page.evaluate(() => document.activeElement?.id || '');
check('作図キャンバスへプログラム的にフォーカスできる',
  canvasFocus === 'cv',
  canvasFocus);

await browser.close();

console.log('\n==== SimpleCAD アクセシビリティ検証結果 ====');
console.log(results.join('\n'));
console.log(`\n合計: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
