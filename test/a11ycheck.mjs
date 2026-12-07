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

// 書出メニュー: 縮尺 select への移動では閉じず、Tab でメニュー外へ出ると閉じる
await page.click('#btnExport');
await page.focus('#expPdfScale');
const exportInside = await page.evaluate(() => document.getElementById('btnExport').getAttribute('aria-expanded'));
await page.focus('button[data-exp="print"]');
await page.keyboard.press('Tab');
const exportTabOut = await page.evaluate(() => ({
  expanded: document.getElementById('btnExport').getAttribute('aria-expanded'),
  hidden: document.getElementById('exportMenu').getAttribute('aria-hidden'),
  inMenu: document.getElementById('exportMenu').contains(document.activeElement),
}));
check('書き出しメニューは縮尺選択では閉じず、Tab で外へ出ると閉じる',
  exportInside === 'true' && exportTabOut.expanded === 'false' && exportTabOut.hidden === 'true' && !exportTabOut.inMenu,
  JSON.stringify({ exportInside, exportTabOut }));

await page.click('#btnExport');
await page.focus('#expSelOnly');
await page.keyboard.press('Shift+Tab');
const exportBackOnButton = await page.evaluate(() => [document.activeElement?.id, document.getElementById('btnExport').getAttribute('aria-expanded')].join());
await page.keyboard.press('Shift+Tab');
const exportShiftTabOut = await page.evaluate(() => [document.getElementById('btnExport').contains(document.activeElement), document.getElementById('btnExport').getAttribute('aria-expanded'), document.getElementById('exportMenu').getAttribute('aria-hidden')].join());
check('書き出しメニューは Shift+Tab で起点ボタンを越えて外へ出ても閉じる',
  exportBackOnButton === 'btnExport,true' && exportShiftTabOut === 'false,false,true',
  JSON.stringify({ exportBackOnButton, exportShiftTabOut }));

// 書出メニュー: 移動先のないフォーカス離脱(blur。relatedTarget === null)でも閉じる。押下直後(待ち無し)でも閉じる
await page.click('#btnExport');
const exportBlur = await page.evaluate(async () => {
  const s = document.getElementById('expPdfScale');
  s.focus();
  const open = document.getElementById('btnExport').getAttribute('aria-expanded');
  s.blur();
  await new Promise(r => setTimeout(r, 50));
  return { open, expanded: document.getElementById('btnExport').getAttribute('aria-expanded'), hidden: document.getElementById('exportMenu').getAttribute('aria-hidden') };
});
check('書き出しメニューは開いた直後(待ち無し)に縮尺選択から blur で外れても閉じる(aria-expanded=false)',
  exportBlur.open === 'true' && exportBlur.expanded === 'false' && exportBlur.hidden === 'true',
  JSON.stringify(exportBlur));

// 書出メニュー: ラベル(PDF縮尺)を押している間の一時的なフォーカス離脱では閉じない
await page.evaluate(() => document.body.click()); // 前の検査が失敗して開いたままでも、閉じた状態から始める
await page.click('#btnExport');
const pdfLabel = await page.locator('#exportMenu label:has(#expPdfScale)').boundingBox();
await page.mouse.move(pdfLabel.x + 4, pdfLabel.y + pdfLabel.height / 2);
await page.mouse.down();
await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
const exportLabelDown = await page.evaluate(() => document.getElementById('btnExport').getAttribute('aria-expanded'));
await page.mouse.up();
await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
const exportLabelUp = await page.evaluate(() => document.getElementById('btnExport').getAttribute('aria-expanded'));
check('書き出しメニューはラベル押下中・押下後も閉じない',
  exportLabelDown === 'true' && exportLabelUp === 'true', JSON.stringify({ exportLabelDown, exportLabelUp }));
await page.keyboard.press('Escape');

// 書出メニュー: 押下中に保留したフォーカス離脱(relatedTarget=null)は、pointercancel で再判定して閉じる。
// メニュー内で離した(pointerup)場合は従来どおり閉じない(Safari でボタン/ラベルにフォーカスが乗らない押下)
await page.evaluate(() => document.body.click());
await page.click('#btnExport');
const exportPtrRejudge = await page.evaluate(async () => {
  const m = document.getElementById('exportMenu'), b = m.querySelector('button[data-exp="svg"]'), exp = () => document.getElementById('btnExport').getAttribute('aria-expanded');
  const wait = () => new Promise(r => setTimeout(r, 50)), ptr = (el, ty) => el.dispatchEvent(new PointerEvent(ty, { bubbles: true, pointerId: 1 }));
  const seq = async end => { b.focus(); ptr(b, 'pointerdown'); b.blur(); await wait(); const held = exp(); ptr(b, end); await wait(); return { held, active: document.activeElement === document.body, after: exp() }; };
  const up = await seq('pointerup');
  const cancel = await seq('pointercancel');
  return { up, cancel, hidden: m.getAttribute('aria-hidden') };
});
check('書き出しメニューは押下中に body へ外れたフォーカスを pointercancel で再判定して閉じ、メニュー内の pointerup では閉じない',
  exportPtrRejudge.up.held === 'true' && exportPtrRejudge.up.active && exportPtrRejudge.up.after === 'true' &&
  exportPtrRejudge.cancel.held === 'true' && exportPtrRejudge.cancel.active && exportPtrRejudge.cancel.after === 'false' && exportPtrRejudge.hidden === 'true',
  JSON.stringify(exportPtrRejudge));
await page.evaluate(() => document.body.click());
// 2本指: 指2の押下で保留が上書きされず、両指の pointercancel 後に閉じる
await page.click('#btnExport');
const exportTwoPtr = await page.evaluate(async () => {
  const m = document.getElementById('exportMenu'), b = m.querySelector('button[data-exp="svg"]'), exp = () => document.getElementById('btnExport').getAttribute('aria-expanded');
  const wait = () => new Promise(r => setTimeout(r, 50)), ptr = (ty, id) => b.dispatchEvent(new PointerEvent(ty, { bubbles: true, pointerId: id }));
  b.focus(); ptr('pointerdown', 1); b.blur(); ptr('pointerdown', 2); await wait(); const held = exp();
  ptr('pointercancel', 1); await wait(); const mid = exp(); ptr('pointercancel', 2); await wait();
  return { held, mid, after: exp(), hidden: m.getAttribute('aria-hidden') };
});
check('書き出しメニューは2本指の押下中に外れたフォーカスを、両指の pointercancel 後に再判定して閉じる',
  exportTwoPtr.held === 'true' && exportTwoPtr.mid === 'true' && exportTwoPtr.after === 'false' && exportTwoPtr.hidden === 'true',
  JSON.stringify(exportTwoPtr));
await page.evaluate(() => document.body.click());
// 2本指: 指1の pointercancel 後に指2がメニュー内で離れても、指1の取消を捨てずに閉じる
await page.click('#btnExport');
const exportCancelThenUp = await page.evaluate(async () => {
  const m = document.getElementById('exportMenu'), b = m.querySelector('button[data-exp="svg"]'), exp = () => document.getElementById('btnExport').getAttribute('aria-expanded');
  const wait = () => new Promise(r => setTimeout(r, 50)), ptr = (ty, id) => b.dispatchEvent(new PointerEvent(ty, { bubbles: true, pointerId: id }));
  b.focus(); ptr('pointerdown', 1); b.blur(); ptr('pointerdown', 2); ptr('pointercancel', 1); await wait(); const mid = exp(); ptr('pointerup', 2); await wait();
  return { mid, after: exp(), hidden: m.getAttribute('aria-hidden') };
});
check('書き出しメニューは指1の pointercancel 後に指2がメニュー内で離れても閉じる(aria-expanded=false)',
  exportCancelThenUp.mid === 'true' && exportCancelThenUp.after === 'false' && exportCancelThenUp.hidden === 'true',
  JSON.stringify(exportCancelThenUp));
await page.evaluate(() => document.body.click());

// 連線入力中に直交/吸着トグルへ Tab で移り Enter しても、トグルだけ動き連線は確定しない
for (const id of ['stOrtho', 'stOsnap']) {
  await page.evaluate(() => window.SimpleCAD.setTool('polyline'));
  const cvBox = await page.locator('#cv').boundingBox();
  for (const [fx, fy] of [[0.45, 0.4], [0.6, 0.5]]) await page.mouse.click(cvBox.x + cvBox.width * fx, cvBox.y + cvBox.height * fy);
  const before = await page.evaluate(id => ({ count: window.SimpleCAD.shapeCount(), pressed: document.getElementById(id).getAttribute('aria-pressed') }), id);
  await page.focus('#' + id);
  await page.keyboard.press('Enter');
  const after = await page.evaluate(id => ({ count: window.SimpleCAD.shapeCount(), pressed: document.getElementById(id).getAttribute('aria-pressed'), drawing: document.getElementById('confirmBar').classList.contains('show') }), id);
  check(`連線中に #${id} で Enter してもトグルのみ切り替わり連線は確定しない`,
    after.count === before.count && after.drawing && after.pressed !== before.pressed,
    JSON.stringify({ before, after }));
  await page.evaluate(id => { document.getElementById('plCancel').click(); document.getElementById(id).click(); }, id); // 入力を取り消しトグルを元に戻す
  await page.evaluate(() => window.SimpleCAD.setTool('select'));
}

// 連線入力中にレイヤー行の「アクティブにする」(div[role=button])で Enter しても連線は確定しない
await page.click('#btnLayers');
await page.evaluate(() => window.SimpleCAD.setTool('polyline'));
{
  const cvBox = await page.locator('#cv').boundingBox();
  for (const [fx, fy] of [[0.45, 0.4], [0.6, 0.5]]) await page.mouse.click(cvBox.x + cvBox.width * fx, cvBox.y + cvBox.height * fy);
  const before = await page.evaluate(() => window.SimpleCAD.shapeCount());
  await page.focus('#layers .ldot[role="button"]');
  await page.keyboard.press('Enter');
  const after = await page.evaluate(() => ({ count: window.SimpleCAD.shapeCount(), drawing: document.getElementById('confirmBar').classList.contains('show'), focus: document.activeElement?.getAttribute('role') }));
  check('連線中にレイヤー行の div[role=button] で Enter しても連線は確定しない',
    after.count === before && after.drawing, JSON.stringify({ before, after }));
  await page.evaluate(() => { document.getElementById('plCancel').click(); window.SimpleCAD.setTool('select'); });
  await page.click('#layerClose');
}

const pressedState = () => page.evaluate(() => ({
  tools: Array.from(document.querySelectorAll('#tools button')).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.tool),
  unset: Array.from(document.querySelectorAll('#tools button,#editBox button')).filter(b => !b.hasAttribute('aria-pressed')).length,
  edit: Array.from(document.querySelectorAll('#editBox button')).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.edit),
}));
const pressedInit = await pressedState();
await page.click('#tools button[data-tool="line"]');
const pressedLine = await pressedState();
await page.click('#editBox button[data-edit="trim"]');
const pressedTrim = await pressedState();
await page.focus('#cv');
await page.keyboard.press('Escape');
const pressedEsc = await pressedState();
check('作図/編集ツールの選択状態が aria-pressed に同期する(初期状態を含む)',
  pressedInit.unset === 0 && pressedInit.tools.join() === 'select' && pressedInit.edit.length === 0 &&
  pressedLine.tools.join() === 'line' &&
  pressedTrim.edit.join() === 'trim' &&
  pressedEsc.edit.length === 0,
  JSON.stringify({ pressedInit, pressedLine, pressedTrim, pressedEsc }));

const toggleStates = [];
for (let i = 0; i < 2; i++) {
  await page.click('#propToggle');
  toggleStates.push(await page.evaluate(() => [
    document.getElementById('props').classList.contains('collapsed'),
    document.getElementById('propToggle').getAttribute('aria-expanded'),
    document.getElementById('propToggle').getAttribute('aria-controls'),
  ].join()));
}
check('#propToggle の aria-expanded がパネル開閉と同期する',
  toggleStates.join('|') === 'true,false,props|false,true,props',
  JSON.stringify(toggleStates));

const orthoState = () => page.evaluate(() => [document.getElementById('stOrtho').getAttribute('aria-pressed'), document.getElementById('cOrtho').checked].join());
const orthoInit = await orthoState();
await page.focus('#cv');
await page.keyboard.press('F8');
const orthoF8 = await orthoState();
await page.click('#stOrtho');
const orthoClick = await orthoState();
check('ステータスバーの直交トグルは F8 で aria-pressed が同期し、クリックで #cOrtho も切り替わる',
  orthoInit === 'false,false' && orthoF8 === 'true,true' && orthoClick === 'false,false',
  JSON.stringify({ orthoInit, orthoF8, orthoClick }));

const liveOff = await page.evaluate(() => ['sx', 'sy', 'szoom'].map(id => document.getElementById(id).closest('[aria-live]')?.getAttribute('aria-live')));
check('連続更新される座標・倍率は live 通知の対象外(aria-live=off)',
  liveOff.every(v => v === 'off'),
  JSON.stringify(liveOff));

await page.setViewportSize({ width: 500, height: 700 }); // 修飾キー群が出る幅
const modStates = [];
for (let i = 0; i < 3; i++) {
  await page.click('#modS');
  modStates.push(await page.evaluate(() => {
    const b = document.getElementById('modS');
    return [b.getAttribute('aria-pressed'), b.getAttribute('aria-label'), b.querySelector('.lbl').textContent].join('/');
  }));
}
check('修飾キーは 次の1回 / 固定 / 解除 を aria-pressed・名前・可視ラベルで区別する',
  modStates.join('|') === 'true/拘束(Shift): 次の1回/拘束|true/拘束(Shift): 固定/固定|false/拘束(Shift): 解除/拘束',
  JSON.stringify(modStates));
await page.setViewportSize({ width: 1000, height: 700 });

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
