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
    (viewport.toolScroll || tools.scrollHeight <= tools.clientHeight + 4), // 320×640 は高さが足りず内部スクロールで全ツールに届く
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

  // 常時見える面(パレット13・上部バー14・編集ツール6)は線画SVGアイコン1個ずつで、絵文字を表示しない
  const icons = await page.evaluate(src => {
    const groups = { tools: '#tools button.tool', top: '#topbar button.tbtn', edit: '#editBox button' };
    const out = { counts: {}, missing: [], tiny: [], emoji: {} };
    const emoji = new RegExp(src, 'u'); // ✂️(U+2702+FE0F)等の記号絵文字・国旗(地域指標)も弾く
    for (const [k, sel] of Object.entries(groups)) {
      const btns = Array.from(document.querySelectorAll(sel));
      out.counts[k] = btns.length;
      for (const b of btns) {
        const svgs = b.querySelectorAll(':scope > svg.i');
        const id = b.id || b.dataset.tool || b.dataset.edit;
        if (svgs.length !== 1) out.missing.push(id);
        else if (k !== 'edit' && svgs[0].getBoundingClientRect().width < 14) out.tiny.push(id);
      }
    }
    for (const sel of ['#topbar', '#tools', '#editBox']) {
      const el = document.querySelector(sel);
      out.emoji[sel] = Array.from(el.innerText || '').filter(ch => emoji.test(ch)).join('');
    }
    return out;
  }, EMOJI_RE_SRC);
  check(`${name}: パレット13・上部バー14・編集ツール6の全ボタンが SVG アイコン(.i)を1つ持ち、可視サイズで描かれる`,
    icons.counts.tools === 13 && icons.counts.top === 14 && icons.counts.edit === 6 && icons.missing.length === 0 && icons.tiny.length === 0,
    JSON.stringify(icons));
  check(`${name}: 上部バー・パレット・編集ツールの文字に絵文字(地域指標・U+1F300–1FAFF・U+2600–27BF・FE0F・Extended_Pictographic・Emoji_Presentation)が残っていない`,
    Object.values(icons.emoji).every(t => t === ''),
    JSON.stringify(icons.emoji));

  if (viewport.mobile) {
    const statusBar = await page.evaluate(() => { const s = document.getElementById('status'); return { scrollWidth: s.scrollWidth, clientWidth: s.clientWidth }; });
    check(`${name}: ステータスバーは横スクロールしない`,
      statusBar.scrollWidth <= statusBar.clientWidth,
      JSON.stringify(statusBar));
    const bar = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('#topbar button')).filter(b => b.getBoundingClientRect().width > 0);
      const rows = {};
      for (const b of btns) { const r = b.getBoundingClientRect(); const k = Math.round(r.top); rows[k] = (rows[k] || 0) + 1; }
      return {
        height: document.getElementById('topbar').getBoundingClientRect().height,
        rows: Object.values(rows),
        small: btns.filter(b => { const r = b.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map(b => b.id),
      };
    });
    // 390px は7列×2段・108px以下、350px以下は5列×3段(5/5/4)で全ボタン44px以上を保つ
    const cols = viewport.cols || 7, expectRows = Array.from({ length: Math.ceil(14 / cols) }, (_, i) => Math.min(cols, 14 - i * cols));
    check(`${name}: 上部バーは空行なしの${cols}列×${expectRows.length}段・高さ${viewport.barMax || 108}px以下・全ボタン44×44px以上`,
      bar.rows.join() === expectRows.join() && bar.height <= (viewport.barMax || 108) && bar.small.length === 0,
      JSON.stringify(bar));
    const panel = await page.evaluate(() => ({
      collapsed: document.getElementById('props').classList.contains('collapsed'),
      expanded: document.getElementById('propToggle').getAttribute('aria-expanded'),
    }));
    check(`${name}: 初期表示でプロパティパネルは畳まれ aria-expanded=false`,
      panel.collapsed && panel.expanded === 'false',
      JSON.stringify(panel));
  }

  if (viewport.mobile) {
    // 指操作ではタップ標的を広げる(基本ルールに後勝ちで負けていないこと)
    const touch = await page.evaluate(() => {
      const size = sel => { const e = document.querySelector(sel); if (!e) return null; const c = getComputedStyle(e); return [parseFloat(c.width), parseFloat(c.height)]; };
      document.getElementById('btnLayers').click();
      const r = { coarse: matchMedia('(pointer: coarse)').matches, swatch: size('#swatches button'), layerBtn: size('.lrow button'), layerClose: size('#layerClose'), helpClose: size('#helpClose'), offsetClose: size('#offsetClose'), onboardClose: size('#onboardClose'), toastBottom: parseFloat(getComputedStyle(document.getElementById('toast')).bottom) };
      document.getElementById('layerClose').click();
      return r;
    });
    const atLeast = (v, n) => v && v[0] >= n && v[1] >= n;
    check(`${name}: 指操作ではスウォッチ30px・レイヤー行ボタン36px・閉じるボタン40px以上に広がる`,
      touch.coarse && atLeast(touch.swatch, 30) && atLeast(touch.layerBtn, 36) &&
      ['layerClose', 'helpClose', 'offsetClose', 'onboardClose'].every(k => atLeast(touch[k], 40)) && touch.toastBottom >= 110,
      JSON.stringify(touch));
  }

  // 以降は初回案内を閉じた通常状態で確認する
  await page.evaluate(() => { const c = document.getElementById('onboardClose'); if (c && c.offsetParent) c.click(); });
  if (!viewport.mobile) {
    const layout = await page.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
      const props = document.getElementById('props'), pr = props.getBoundingClientRect();
      const left = pr.left + props.clientLeft, top = pr.top + props.clientTop;
      const tb = document.getElementById('topbar');
      const viewIds = ['btnFit', 'btnLayers', 'btnFull', 'btnHelp'];
      const rest = Array.from(tb.querySelectorAll('button')).filter(b => b.getBoundingClientRect().width > 0 && !viewIds.includes(b.id));
      return {
        scrollTop: props.scrollTop,
        view: { left, top, right: left + props.clientWidth, bottom: top + props.clientHeight },
        edit: Array.from(props.querySelectorAll('#editBox button')).map(b => {
          const r = box(b), hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return { edit: b.dataset.edit, ...r, hit: !!hit && (hit === b || b.contains(hit)) };
        }),
        topbarHeight: tb.getBoundingClientRect().height,
        restRight: Math.max(...rest.map(b => b.getBoundingClientRect().right)),
        viewLeft: Math.min(...viewIds.map(id => document.getElementById(id).getBoundingClientRect().left)),
        viewRight: Math.max(...viewIds.map(id => document.getElementById(id).getBoundingClientRect().right)),
      };
    });
    const vp = { left: 0, top: 0, right: snapshot.innerWidth, bottom: snapshot.innerHeight };
    check(`${name}: 編集ツール6個は初期表示(初回案内を閉じた状態)でスクロールなしにプロパティパネル内に見える`,
      layout.scrollTop === 0 && layout.edit.length === 6 &&
      layout.edit.every(b => b.hit && rectContained(b, layout.view) && rectContained(b, vp)),
      JSON.stringify({ view: layout.view, edit: layout.edit }));
    check(`${name}: 上部バーは1段(高さ52px以下)で表示系4ボタン(Fit/レイヤー/全画面/ヘルプ)が右端側にある`,
      layout.topbarHeight <= 52 && layout.viewLeft > layout.restRight && layout.viewRight >= snapshot.innerWidth - 24,
      JSON.stringify({ topbarHeight: layout.topbarHeight, restRight: layout.restRight, viewLeft: layout.viewLeft, viewRight: layout.viewRight }));
  }

  // レイヤーパネルはツールパレットの右に出て重ならない
  await page.click('#btnLayers');
  const layerBoxes = await page.evaluate(() => ['tools', 'layers'].map(id => {
    const r = document.getElementById(id).getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }));
  check(`${name}: レイヤーパネルはツールパレットと重ならない`,
    layerBoxes[1].right > layerBoxes[1].left && !overlaps(layerBoxes[0], layerBoxes[1]),
    JSON.stringify(layerBoxes));
  if (viewport.mobile) {
    // 狭幅: レイヤーパネルを開いたまま保存失敗通知が出ても重ならず、最下段レイヤー行の操作を奪わない
    const layerNotice = await page.evaluate(() => {
      const n = document.getElementById('autosaveNotice'); n.hidden = false; n.setAttribute('aria-hidden', 'false');
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
      const rows = document.querySelectorAll('#layers .lrow'), last = rows[rows.length - 1];
      const hits = last ? Array.from(last.querySelectorAll('button')).map(b => { const r = b.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === b || b.contains(h)); }) : [];
      const out = { layers: box(document.getElementById('layers')), notice: box(n), mods: box(document.getElementById('mods')), hits };
      n.hidden = true; n.setAttribute('aria-hidden', 'true');
      return out;
    });
    check(`${name}: レイヤーパネルは保存失敗通知・修飾キー列と重ならず最下段レイヤーの操作が押せる`,
      layerNotice.notice.bottom > layerNotice.notice.top && !overlaps(layerNotice.layers, layerNotice.notice) && !overlaps(layerNotice.layers, layerNotice.mods) &&
      layerNotice.hits.length > 0 && layerNotice.hits.every(Boolean),
      JSON.stringify(layerNotice));
  }
  await page.click('#layerClose');

  // ポリライン作図中に保存失敗通知が出ても、確定/キャンセル/JSON保存/再試行がすべて押せる
  await page.evaluate(() => window.SimpleCAD.setTool('polyline'));
  const cvBox = await page.locator('#cv').boundingBox();
  for (const [fx, fy] of [[0.45, 0.35], [0.65, 0.4]]) {
    const x = cvBox.x + cvBox.width * fx, y = cvBox.y + cvBox.height * fy;
    if (viewport.mobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
  }
  await page.evaluate(() => { const n = document.getElementById('autosaveNotice'); n.hidden = false; n.setAttribute('aria-hidden', 'false'); });
  const reach = await page.evaluate(() => {
    const mods = document.getElementById('mods').getBoundingClientRect();
    return ['plCancel', 'plDone', 'autosaveDownload', 'autosaveRetry'].map(id => {
      const el = document.getElementById(id), r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const onMods = mods.width > 0 && r.left < mods.right && r.right > mods.left && r.top < mods.bottom && r.bottom > mods.top;
      return { id, ok: r.width > 0 && !!hit && (hit === el || el.contains(hit)) && !onMods, hit: hit && (hit.id || hit.className) };
    });
  });
  check(`${name}: ポリライン作図中の保存失敗通知と確定ボタンが重ならずすべてクリックできる`,
    reach.every(r => r.ok),
    JSON.stringify(reach));

  await page.close();
}

// 動きを減らす設定: 押下の縮小・ダイアログ出現・トーストのフェードを止める(通常時は動くことも確かめて検査の空振りを防ぐ)
async function runReducedMotion(browser) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD && typeof window.SimpleCAD.shapeCount === 'function', null, { timeout: 5000 });
  await page.evaluate(() => { const c = document.getElementById('onboardClose'); if (c && c.offsetParent) c.click(); });
  const probe = async () => {
    const pressed = {};
    for (const sel of ['#btnFit', '#tools button.tool[data-tool="select"]']) {
      const b = await page.locator(sel).boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(250); // 120ms の押下遷移が終わってから読む
      pressed[sel] = await page.evaluate(s => getComputedStyle(document.querySelector(s)).transform, sel);
      await page.mouse.up();
    }
    const motion = await page.evaluate(() => {
      const dur = el => getComputedStyle(el).transitionDuration;
      document.getElementById('btnHelp').click();
      const card = document.querySelector('#help .helpcard');
      const r = { openOpacity: getComputedStyle(card).opacity, card: dur(card), toast: dur(document.getElementById('toast')),
        tbtn: dur(document.getElementById('btnFit')), tool: dur(document.querySelector('#tools button.tool')) };
      return r;
    });
    await page.keyboard.press('Escape');
    return { pressed, ...motion };
  };
  const isZero = d => d.split(',').every(v => parseFloat(v) === 0);
  const normal = await probe();
  check('motion: 通常設定では押下が縮み、ダイアログ・トーストに遷移がある',
    Object.values(normal.pressed).every(t => /^matrix\(0\.97/.test(t)) && !isZero(normal.card) && !isZero(normal.toast) &&
    !isZero(normal.tbtn) && !isZero(normal.tool) && Number(normal.openOpacity) < 1,
    JSON.stringify(normal));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await probe();
  check('reduced-motion: 押下の縮小・ダイアログ出現・トーストのフェード・ボタンの transform 遷移が無効',
    Object.values(reduced.pressed).every(t => t === 'none') && isZero(reduced.card) && isZero(reduced.toast) &&
    isZero(reduced.tbtn) && isZero(reduced.tool) && reduced.openOpacity === '1',
    JSON.stringify(reduced));
  await page.close();
}

// 狭幅で Canvas 2D が取れないとき、普段は隠す #hint の復旧案内を折り返して全文見せる
async function runCanvasFailure(browser, width = 390, height = 844) {
  const mobile = width < 700;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) { return this.id === 'cv' && type === '2d' ? null : orig.call(this, type, ...args); };
  });
  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD && document.getElementById('hint').textContent.includes('Canvas 2D'), null, { timeout: 5000 });
  const hint = await page.evaluate(() => {
    const h = document.getElementById('hint'), r = h.getBoundingClientRect(), s = document.getElementById('status');
    return { cls: h.className, display: getComputedStyle(h).display, width: r.width, height: r.height, right: r.right, innerWidth, ov: getComputedStyle(h).overflow, fs: parseFloat(getComputedStyle(h).fontSize),
      clipX: h.scrollWidth > h.clientWidth + 1, clipY: h.scrollHeight > h.clientHeight + 1, statusScroll: s.scrollWidth > s.clientWidth };
  });
  check(`${width}px: Canvas 2D 取得失敗時は幅によらず #hint の復旧案内が省略・クリップされず全文見える`,
    hint.cls.includes('hint-err') && hint.display !== 'none' && hint.width > 100 && hint.height > 0 && hint.right <= hint.innerWidth + 0.5 &&
    !hint.clipX && !hint.clipY && !hint.statusScroll && hint.ov === 'visible' && (width >= 700 || hint.height > hint.fs * 1.8), // 600px 未満は全文が1行に収まらないので折り返す
    JSON.stringify(hint));
  await page.close();
}

const EMOJI_RE_SRC = String.raw`\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}]|⃣|️`; // 範囲指定(U+2600-27BF 等)は ✓ ✕ のような通常記号まで拾うので Unicode 属性で判定する。⃣(U+20E3)/️(U+FE0F)は絵文字化の結合文字
{ // 自己テスト: 国旗(地域指標の組)・記号絵文字は検出し、通常の和文・記号は検出しない(innerText は1コードポイントずつ判定する)
  const re = new RegExp(EMOJI_RE_SRC, 'u'), hit = t => Array.from(t).some(ch => re.test(ch));
  const yes = ['🇯🇵', '\u{1F1EF}', '✂', '✂️', '🖨', '1⃣'], no = ['寸法 1:100 → ← ° ± × ÷ ⌀ mm', '✓', '→', '×', '✕', '和文', 'mm'];
  check('絵文字判定の正規表現は 🇯🇵・✂・✂️・🖨・1⃣ を検出し、和文・矢印・✓・✕・単位記号は検出しない',
    yes.every(hit) && !no.some(hit),
    JSON.stringify({ missed: yes.filter(t => !hit(t)), falseHit: no.filter(hit) }));
}

// 狭幅 320×640 / タッチ 561×700: レイヤー多数＋連線中＋通知2つが同時に出ても、レイヤーパネルは #dock・#mods・#props を覆わない
async function runLayersDock(browser, width = 320, height = 640) {
  const tag = width === 320 ? 'mobile320' : `touch${width}`;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD, null, { timeout: 5000 });
  await page.evaluate(() => { const c = document.getElementById('onboardClose'); if (c && c.offsetParent) c.click(); });
  // 連線は先に始める(レイヤーパネルは上端近くまで伸びて canvas を覆うので、開いた後ではタップが届かない)
  await page.evaluate(() => window.SimpleCAD.setTool('polyline'));
  const cvBox = await page.locator('#cv').boundingBox();
  for (const [fx, fy] of width === 320 ? [[0.4, 0.65], [0.7, 0.7]] : [[0.25, 0.75], [0.5, 0.8]]) await page.touchscreen.tap(cvBox.x + cvBox.width * fx, cvBox.y + cvBox.height * fy);
  await page.click('#btnLayers');
  for (let i = 0; i < 6; i++) await page.click('#layerAdd');
  await page.evaluate(() => { for (const id of ['autosaveNotice', 'tabConflictNotice']) { const n = document.getElementById(id); n.hidden = false; n.setAttribute('aria-hidden', 'false'); } });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const res = await page.evaluate(() => {
    const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    const hit = id => { const c = document.getElementById(id), cr = c.getBoundingClientRect(), el = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2); return !!el && c.contains(el); };
    return { coarse: matchMedia('(pointer: coarse)').matches, layers: box('layers'), dock: box('dock'), mods: box('mods'), props: box('props'), propToggle: box('propToggle'), rows: document.querySelectorAll('#layers .lrow').length, drawing: document.getElementById('confirmBar').classList.contains('show'),
      notices: ['autosaveNotice', 'tabConflictNotice'].filter(id => document.getElementById(id).getBoundingClientRect().height > 0).length, closeHit: hit('layerClose'), toggleHit: hit('propToggle') };
  });
  check(`${tag}: レイヤー多数＋連線中＋通知2つでもレイヤーパネルは #dock・#mods・#props・#propToggle と重ならない`,
    res.coarse && res.rows >= 7 && res.drawing && res.layers.bottom > res.layers.top && res.dock.bottom > res.dock.top &&
    !['dock', 'mods', 'props', 'propToggle'].some(k => overlaps(res.layers, res[k])),
    JSON.stringify(res));
  check(`${tag}: 通知2つ＋連線中でもレイヤーパネルは見出し+1行(88px以上)残り、#layerClose と #propToggle を押せる`,
    res.notices === 2 && res.layers.bottom - res.layers.top >= 88 && res.closeHit && res.toggleHit && res.layers.bottom <= res.dock.top + 0.5,
    JSON.stringify(res));
  await page.close();
}

// スマホ横向き 640×320: #main が低くても #dock が潰れず、連線中＋保存失敗通知の確定/キャンセル/JSON保存が画面内で押せる
async function runLandscapeDock(browser) {
  const page = await browser.newPage({ viewport: { width: 640, height: 320 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD, null, { timeout: 5000 });
  await page.evaluate(() => { const c = document.getElementById('onboardClose'); if (c && c.offsetParent) c.click(); });
  await page.evaluate(() => window.SimpleCAD.setTool('polyline'));
  const cvBox = await page.locator('#cv').boundingBox();
  for (const [fx, fy] of [[0.4, 0.3], [0.6, 0.35]]) await page.touchscreen.tap(cvBox.x + cvBox.width * fx, cvBox.y + cvBox.height * fy);
  await page.evaluate(() => { const n = document.getElementById('autosaveNotice'); n.hidden = false; n.setAttribute('aria-hidden', 'false'); });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const res = await page.evaluate(() => ({ dockH: document.getElementById('dock').getBoundingClientRect().height, drawing: document.getElementById('confirmBar').classList.contains('show'),
    btns: ['plDone', 'plCancel', 'autosaveDownload'].map(id => {
      const el = document.getElementById(id), r = el.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { id, ok: r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && !!h && (h === el || el.contains(h)), hit: h && (h.id || h.className) };
    }) }));
  check('landscape640x320: 連線中＋保存失敗通知でも #dock は潰れず確定/キャンセル/JSON保存が画面内で押せる',
    res.drawing && res.dockH > 0 && res.btns.every(b => b.ok), JSON.stringify(res));
  await page.close();
}

// スマホ横向き 640×320: レイヤーパネルを開いても一覧行が潰れず、#props・#mods・#dock と重ならず、行をタップできる
async function runLandscapeLayers(browser) {
  const page = await browser.newPage({ viewport: { width: 640, height: 320 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD, null, { timeout: 5000 });
  await page.evaluate(() => { const c = document.getElementById('onboardClose'); if (c && c.offsetParent) c.click(); });
  await page.click('#btnLayers');
  for (let i = 0; i < 6; i++) await page.click('#layerAdd');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const res = await page.evaluate(() => {
    const box = r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const boxOf = id => box(document.getElementById(id).getBoundingClientRect());
    const lay = boxOf('layers');
    // 行は折り返して縦に長いので、行の中のボタン(表示・ロック等)が完全に見えて押せるかで判定する
    const rowEls = [...document.querySelectorAll('#layers .lrow')];
    const btns = rowEls.map(row => row.querySelector('button')).filter(Boolean).map(el => {
      const r = el.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const full = r.width > 0 && r.height > 0 && r.top >= lay.top && r.bottom <= lay.bottom && r.left >= lay.left && r.right <= lay.right &&
        r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
      return { ok: full && !!h && el.contains(h), top: r.top, bottom: r.bottom, hit: h && (h.id || h.className) };
    });
    return { coarse: matchMedia('(pointer: coarse)').matches, layers: lay, props: boxOf('props'), mods: boxOf('mods'), dock: boxOf('dock'), rows: rowEls.length, okRows: btns.filter(r => r.ok).length, sample: btns.slice(0, 3) };
  });
  check('landscape640x320: レイヤーパネルは #props・#mods・#dock と重ならない',
    res.coarse && res.layers.bottom > res.layers.top && !['props', 'mods', 'dock'].some(k => overlaps(res.layers, res[k])), JSON.stringify(res));
  check('landscape640x320: レイヤー一覧の行のボタンが1行以上パネル内・画面内に完全に表示され、中心をタップできる',
    res.rows >= 7 && res.okRows >= 1, JSON.stringify(res));
  await page.close();
}

const browser = await chromium.launch();
await runViewport(browser, { name: 'desktop', width: 1000, height: 700, mobile: false });
await runViewport(browser, { name: 'mobile', width: 390, height: 844, mobile: true });
await runViewport(browser, { name: 'mobile320', width: 320, height: 640, mobile: true, cols: 5, barMax: 160, toolScroll: true });
for (const w of [390, 561]) await runCanvasFailure(browser, w);
await runCanvasFailure(browser, 1000, 700);
await runLayersDock(browser);
await runLayersDock(browser, 561, 700);
await runLandscapeDock(browser);
await runLandscapeLayers(browser);
await runReducedMotion(browser);
await browser.close();

console.log('\n==== SimpleCAD 視覚レイアウト検証結果 ====');
console.log(results.join('\n'));
console.log(`\n合計: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
