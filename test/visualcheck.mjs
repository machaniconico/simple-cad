// Visual layout smoke checks for desktop and mobile app shells.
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

function rectContained(inner, outer, inset = 0) {
  return inner &&
    outer &&
    inner.left >= outer.left + inset - 0.5 &&
    inner.top >= outer.top + inset - 0.5 &&
    inner.right <= outer.right - inset + 0.5 &&
    inner.bottom <= outer.bottom - inset + 0.5;
}

function overlaps(a, b) {
  if (!a || !b) return false;
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) > 0;
}

async function collectSnapshot(page) {
  return page.evaluate(() => {
    const rectFor = id => {
      const el = document.getElementById(id);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        id,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        scrollWidth: el.scrollWidth,
        scrollHeight: el.scrollHeight,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
        overflowX: style.overflowX,
        overflowY: style.overflowY,
      };
    };
    const isVisible = el => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        el.getAttribute('aria-hidden') !== 'true' &&
        rect.width > 0 &&
        rect.height > 0;
    };
    const clippedControls = Array.from(document.querySelectorAll('button,select,input,textarea,.lbl,.title,#status span'))
      .filter(isVisible)
      .filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map(el => ({
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        className: String(el.className || ''),
        text: (el.textContent || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
    const canvas = document.getElementById('cv');
    const ctx = canvas.getContext('2d');
    const samplePoints = [
      [0.10, 0.10],
      [0.25, 0.50],
      [0.50, 0.50],
      [0.75, 0.50],
      [0.90, 0.90],
    ];
    const pixelKeys = samplePoints.map(([x, y]) => {
      const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(canvas.width * x)));
      const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(canvas.height * y)));
      const data = Array.from(ctx.getImageData(px, py, 1, 1).data);
      return data.join(',');
    });
    return {
      innerWidth,
      innerHeight,
      devicePixelRatio,
      documentWidth: document.documentElement.clientWidth,
      documentHeight: document.documentElement.clientHeight,
      bodyScrollWidth: document.body.scrollWidth,
      bodyScrollHeight: document.body.scrollHeight,
      boxes: {
        app: rectFor('app'),
        topbar: rectFor('topbar'),
        main: rectFor('main'),
        canvas: rectFor('cv'),
        tools: rectFor('tools'),
        props: rectFor('props'),
        status: rectFor('status'),
      },
      canvasBacking: {
        width: canvas.width,
        height: canvas.height,
      },
      pixelKeys,
      uniquePixelCount: new Set(pixelKeys).size,
      clippedControls,
      topbarButtons: Array.from(document.querySelectorAll('#topbar button'))
        .filter(isVisible)
        .map(el => el.id || (el.textContent || '').trim()),
    };
  });
}

async function runViewport(browser, viewport) {
  const page = await browser.newPage({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    deviceScaleFactor: viewport.mobile ? 2 : 1,
  });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('dialog', d => d.dismiss().catch(() => {}));

  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD && typeof window.SimpleCAD.shapeCount === 'function', null, { timeout: 5000 });
  const png = await page.screenshot({ fullPage: false });
  const snapshot = await collectSnapshot(page);
  const { app, topbar, main, canvas, tools, props, status } = snapshot.boxes;
  const name = viewport.name;
  const expectedCanvasWidth = Math.round(canvas.width * snapshot.devicePixelRatio);
  const expectedCanvasHeight = Math.round(canvas.height * snapshot.devicePixelRatio);

  check(`${name}: コンソールエラーなしで表示される`,
    errors.length === 0,
    errors.join(' | '));
  check(`${name}: スクリーンショットをPNGとして取得できる`,
    png.length > 1000 && png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    `bytes=${png.length}`);
  check(`${name}: アプリシェルは文書全体の横/縦スクロールを発生させない`,
    snapshot.bodyScrollWidth <= snapshot.innerWidth &&
    snapshot.bodyScrollHeight <= snapshot.innerHeight &&
    app.width === snapshot.innerWidth &&
    app.height === snapshot.innerHeight,
    JSON.stringify({ bodyScrollWidth: snapshot.bodyScrollWidth, bodyScrollHeight: snapshot.bodyScrollHeight, innerWidth: snapshot.innerWidth, innerHeight: snapshot.innerHeight, app }));
  check(`${name}: topbar/main/status が縦に重ならず並ぶ`,
    topbar.top >= -0.5 &&
    topbar.bottom <= main.top + 0.5 &&
    main.bottom <= status.top + 0.5 &&
    status.bottom <= snapshot.innerHeight + 0.5,
    JSON.stringify({ topbar, main, status }));
  check(`${name}: 作図キャンバスはmain領域を満たす`,
    rectContained(canvas, main) &&
    canvas.width >= Math.min(320, viewport.width) &&
    canvas.height >= Math.min(360, viewport.height - 160),
    JSON.stringify({ canvas, main }));
  check(`${name}: Canvas backing store はDPRに追従する`,
    Math.abs(snapshot.canvasBacking.width - expectedCanvasWidth) <= 2 &&
    Math.abs(snapshot.canvasBacking.height - expectedCanvasHeight) <= 2,
    JSON.stringify({ backing: snapshot.canvasBacking, expectedCanvasWidth, expectedCanvasHeight, dpr: snapshot.devicePixelRatio }));
  check(`${name}: Canvasは複数色で描画され非空に見える`,
    snapshot.uniquePixelCount >= 2 &&
    snapshot.pixelKeys.every(key => !key.endsWith(',0')),
    JSON.stringify({ uniquePixelCount: snapshot.uniquePixelCount, pixelKeys: snapshot.pixelKeys }));
  check(`${name}: 左ツールパレットは作図領域内に収まり内部スクロールできる`,
    rectContained(tools, main, 8) &&
    tools.overflowY === 'auto' &&
    tools.scrollHeight <= tools.clientHeight + 4,
    JSON.stringify(tools));
  check(`${name}: プロパティパネルは作図領域内に収まり内部スクロールできる`,
    rectContained(props, main, 8) &&
    props.overflowY === 'auto' &&
    props.right <= snapshot.innerWidth - 8 + 0.5 &&
    props.bottom <= status.top - 8 + 0.5,
    JSON.stringify(props));
  check(`${name}: 左右パネルは互いに重ならずキャンバス操作面を残す`,
    !overlaps(tools, props) &&
    props.left - tools.right >= Math.min(120, snapshot.innerWidth * 0.25),
    JSON.stringify({ tools, props }));
  check(`${name}: 可視ボタン/入力/ステータス文字はクリップしない`,
    snapshot.clippedControls.length === 0,
    JSON.stringify(snapshot.clippedControls.slice(0, 10)));
  check(`${name}: 上部主要ボタン群は表示されている`,
    ['btnNew', 'btnFit', 'btnLayers', 'btnHelp', 'btnSave', 'btnLoad', 'btnExport'].every(id => snapshot.topbarButtons.includes(id)),
    JSON.stringify(snapshot.topbarButtons));

  await page.close();
}

const browser = await chromium.launch();
await runViewport(browser, { name: 'desktop', width: 1000, height: 700, mobile: false });
await runViewport(browser, { name: 'mobile', width: 390, height: 844, mobile: true });
await browser.close();

console.log('\n==== SimpleCAD 視覚レイアウト検証結果 ====');
console.log(results.join('\n'));
console.log(`\n合計: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
