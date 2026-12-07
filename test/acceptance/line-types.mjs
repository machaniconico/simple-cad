// 線種(一点鎖線 dashdot / 二点鎖線 dashdotdot) 受け入れテスト (R3 / LT-01..LT-29, LT-31..LT-33)
// 仕様: .omc/plans/line-type-spec.md §10。LT-30 は .omc/plans/line-type-diffguard.mjs(マージ前ゲート専用・本ファイルに含めない)。実装者は編集禁止(誤りは基準作成側へ差し戻す)。
// 実行: node test/acceptance/line-types.mjs
// 各チェックは独立したブラウザコンテキスト(localStorage も別・viewport 1280x720)で実行し、1 件の失敗/例外が他に波及しない。
// ACCEPTANCE_SKIP=LT-29 のようにカンマ区切りで指定すると、その LT は SKIP として扱う(失敗にも成功にも数えない)。
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { spawnSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const url = pathToFileURL(join(ROOT, 'index.html')).href;

const SKIP = new Set((process.env.ACCEPTANCE_SKIP || '').split(',').map(s => s.trim()).filter(Boolean));

// ---------- 判定ヘルパー ----------
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x))
  ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : (typeof x === 'number' && !Number.isFinite(x) ? String(x) : x));
function eq(actual, expected, label) {
  if (canon(actual) !== canon(expected)) throw new Error(`${label}: expected ${canon(expected)} but got ${canon(actual)}`);
}
function ok(cond, label) { if (!cond) throw new Error(label); }
const hasKey = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

// ---------- フィクスチャ ----------
const LINE_COMMON = { fill: null, dashOffset: 0, lineCap: 'round', lineJoin: 'round', miterLimit: 4, rot: 0 };
const ln = (id, layer, y, stroke, strokeWidth, dash, extra = {}) =>
  ({ id, type: 'line', layer, x1: 0, y1: y, x2: 100, y2: y, stroke, strokeWidth, dash, ...LINE_COMMON, ...extra });
const LY = (id, name, extra = {}) => ({ id, name, visible: true, locked: false, ...extra });
const DASH5 = ['solid', 'dashed', 'dotted', 'dashdot', 'dashdotdot'];
const DASH5_LABELS = ['実線', '破線', '点線', '一点鎖線', '二点鎖線'];
const T_DASHES = ['solid', 'dashed', 'dotted', 'dashdot', 'dashdotdot', 'dashdot']; // t1..t6

const fixLT = () => ({
  layers: [
    LY('L1', 'AXIS', { stroke: '#ff0000', strokeWidth: 1.5, dash: 'dashdot' }),
    LY('L2', 'OTHER', { stroke: '#0000ff', strokeWidth: 0.5, dash: 'solid' }),
  ],
  activeLayer: 'L2', nextId: 7, nextLayerId: 3,
  shapes: [
    ln('t1', 'L2', 0, '#000000', 2, 'solid'),
    ln('t2', 'L2', 20, '#000000', 2, 'dashed'),
    ln('t3', 'L2', 40, '#000000', 2, 'dotted'),
    ln('t4', 'L2', 60, '#000000', 2, 'dashdot'),
    ln('t5', 'L2', 80, '#000000', 2, 'dashdotdot'),
    ln('t6', 'L1', 100, '#ff0000', 1.5, 'dashdot', { byLayer: 7 }),
  ],
});
const fixEmpty = () => ({ layers: [LY('L1', 'レイヤー1')], shapes: [], activeLayer: 'L1', nextId: 1, nextLayerId: 2 });
const fixCanvas = (scale, x2, UI0, GRID0) => ({
  ...fixEmpty(),
  view: { scale, offsetX: 50, offsetY: 200 },
  grid: { ...GRID0, show: false },
  ui: { ...UI0, light: true },
  nextId: 4,
  shapes: [
    ln('c0', 'L1', 0, '#ff0000', 3, 'dashed', { lineCap: 'butt', x2 }),
    ln('c1', 'L1', 5, '#ff0000', 3, 'dashdot', { lineCap: 'butt', x2 }),
    ln('c2', 'L1', 10, '#ff0000', 3, 'dashdotdot', { lineCap: 'butt', x2 }),
  ],
});

// ---------- DXF 手書き ----------
const dxfText = pairs => pairs.flatMap(p => [String(p[0]), String(p[1])]).join('\n');
const lineEnt = (layer, x1, y1, x2, y2, extra = []) => [[0, 'LINE'], [8, layer], ...extra, [10, x1], [20, y1], [11, x2], [21, y2]];
// DXF-NAME(n): ENTITIES だけ。LINE 1 本(8=0, 6=n, (0,0)-(10,0))。n が null ならコード 6 を省く
const dxfName = n => dxfText([[0, 'SECTION'], [2, 'ENTITIES'], ...lineEnt('0', 0, 0, 10, 0, n === null ? [] : [[6, n]]), [0, 'ENDSEC'], [0, 'EOF']]);
// DXF-PAT(n, p): TABLES に LTYPE 1 件(2=n, 73=p の長さ, p の各要素を 49)、ENTITIES に LINE 1 本(8=0, 6=n)
const dxfPat = (n, p) => dxfText([
  [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LTYPE'],
  [0, 'LTYPE'], [2, n], [73, p.length], ...p.map(v => [49, v]),
  [0, 'ENDTAB'], [0, 'ENDSEC'],
  [0, 'SECTION'], [2, 'ENTITIES'], ...lineEnt('0', 0, 0, 10, 0, [[6, n]]), [0, 'ENDSEC'], [0, 'EOF'],
]);
// DXF-LAYER: TABLES に LAYER AXIS(70=0, 62=1, 6=CENTER, 370=150)。ENTITIES に LINE 3 本(すべて 8=AXIS)
const dxfLayer = () => dxfText([
  [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'],
  [0, 'LAYER'], [2, 'AXIS'], [70, 0], [62, 1], [6, 'CENTER'], [370, 150],
  [0, 'ENDTAB'], [0, 'ENDSEC'],
  [0, 'SECTION'], [2, 'ENTITIES'],
  ...lineEnt('AXIS', 0, 0, 100, 0),                                              // e1 様式コードなし
  ...lineEnt('AXIS', 0, -20, 100, -20, [[6, 'PHANTOM']]),                        // e2
  ...lineEnt('AXIS', 0, -40, 100, -40, [[62, 256], [6, 'BYLAYER'], [370, -1]]),  // e3
  [0, 'ENDSEC'], [0, 'EOF'],
]);
// DXF-ARC: ENTITIES だけ。ARC 1 個(8=0, 6=DIVIDE, 10=50, 20=50, 40=20, 50=0, 51=90)
const dxfArc = () => dxfText([
  [0, 'SECTION'], [2, 'ENTITIES'],
  [0, 'ARC'], [8, '0'], [6, 'DIVIDE'], [10, 50], [20, 50], [40, 20], [50, 0], [51, 90],
  [0, 'ENDSEC'], [0, 'EOF'],
]);
// SVG-SHAPES: 全要素に stroke="#ff0000" fill="none" stroke-dasharray="8,2,0.6,2,0.6,2"
const svgShapes = () => {
  const A = 'stroke="#ff0000" fill="none" stroke-dasharray="8,2,0.6,2,0.6,2"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">` +
    `<rect x="10" y="10" width="40" height="20" ${A}/>` +
    `<circle cx="100" cy="30" r="15" ${A}/>` +
    `<ellipse cx="160" cy="30" rx="25" ry="12" ${A}/>` +
    `<polyline points="10,80 50,80 50,110" ${A}/>` +
    `<polygon points="80,80 120,80 100,110" ${A}/>` +
    `<path d="M 150 80 L 190 80 L 190 110" ${A}/>` +
    `<text x="10" y="150" ${A}>中心線</text></svg>`;
};
const svgDash = d => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><line x1="0" y1="0" x2="50" y2="0" stroke="#000" stroke-dasharray="${d}"/></svg>`;

// 出力 DXF を (コード,値) の対に分解し、0 で区切ったレコードにする
function dxfRecords(dxf) {
  const lines = dxf.split(/\r?\n/);
  const recs = [];
  let section = '', cur = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim(), value = lines[i + 1].trim();
    if (code === '0') {
      cur = { section, type: value, pairs: [] };
      recs.push(cur);
      if (value === 'ENDSEC') { section = ''; cur.section = ''; }
    } else if (cur) {
      cur.pairs.push([code, value]);
      if (cur.type === 'SECTION' && code === '2') { section = value; cur.section = value; }
    }
  }
  return recs;
}
const recGet = (rec, code) => { const p = rec.pairs.find(x => x[0] === String(code)); return p ? p[1] : undefined; };
const recAll = (rec, code) => rec.pairs.filter(p => p[0] === String(code)).map(p => p[1]);
const entSection = dxf => dxfRecords(dxf).filter(r => r.section === 'ENTITIES' && r.type !== 'SECTION');
const entLines = dxf => entSection(dxf).filter(r => r.type === 'LINE');
const ltypeRecs = dxf => dxfRecords(dxf).filter(r => r.section === 'TABLES' && r.type === 'LTYPE');
const layerRec = (dxf, name) => {
  const r = dxfRecords(dxf).find(x => x.section === 'TABLES' && x.type === 'LAYER' && recGet(x, 2) === name);
  if (!r) throw new Error(`LAYER ${name} が出力にない`);
  return r;
};

// SVG の要素(開始タグ)
const svgLines = svg => (svg.match(/<line [^>]*>/g) || []);
const dasharrayOf = tag => { const m = tag.match(/\sstroke-dasharray="([^"]*)"/); return m ? m[1] : null; };
const dashoffsetOf = tag => { const m = tag.match(/\sstroke-dashoffset="([^"]*)"/); return m ? m[1] : null; };
const SVG_DA_T = [null, '5,3', '0.6,2', '8,2,0.6,2', '8,2,0.6,2,0.6,2', '8,2,0.6,2'];

// ---------- ブラウザ操作ヘルパー ----------
async function load(page, over) {
  await page.evaluate(o => {
    const d = window.SimpleCAD.dumpJSON();
    window.SimpleCAD.loadJSON({ format: d.format, units: d.units, version: d.version, ...o });
  }, over);
}
const S = (page) => page.evaluate(() => JSON.parse(JSON.stringify({ layers: window.SimpleCAD.state.layers, shapes: window.SimpleCAD.state.shapes })));
const D = (page) => page.evaluate(() => window.SimpleCAD.dumpJSON());
const byId = (list, id) => list.find(x => x.id === id);
const frames = (page, n = 2) => page.evaluate(async n => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); }, n);
const domClick = (page, sel) => page.evaluate(sel => { const el = document.querySelector(sel); if (!el) throw new Error('要素なし: ' + sel); el.click(); }, sel);
const setPDash = (page, value) => page.evaluate(v => {
  const el = document.getElementById('pDash'); if (!el) throw new Error('要素なし: #pDash');
  el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, value);
const ids = async page => (await S(page)).shapes.map(s => s.id);
const newShapes = async (page, beforeIds) => (await S(page)).shapes.filter(s => !beforeIds.includes(s.id));
async function canvasBox(page) { return await (await page.$('#cv')).boundingBox(); }
async function drag(page, x1, y1, x2, y2) {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + x1, box.y + y1);
  await page.mouse.down();
  await page.mouse.move(box.x + (x1 + x2) / 2, box.y + (y1 + y2) / 2);
  await page.mouse.move(box.x + x2, box.y + y2);
  await page.mouse.up();
}
// 新規ページの dumpJSON から BASE / STYLE0 / GRID0 / UI0 を得る
const fresh = async page => {
  const d = await D(page);
  return { keys: Object.keys(d).sort(), STYLE0: d.style, GRID0: d.grid, UI0: d.ui, version: d.version };
};
const dashes = shapes => shapes.map(s => s.dash);
const tShapes = (st) => ['t1', 't2', 't3', 't4', 't5', 't6'].map(i => byId(st.shapes, i));

// ---------- キャンバス画素 ----------
async function samplePixels(page, scale, rows) {
  await frames(page, 2);
  return page.evaluate(({ scale, rows }) => {
    const cv = document.getElementById('cv');
    const k = cv.width / cv.clientWidth;
    const ctx = cv.getContext('2d');
    const out = [];
    for (const [r, ms] of rows) {
      const row = [];
      for (const m of ms) {
        const px = ctx.getImageData(Math.floor((50 + m * scale) * k), Math.floor((200 + r * 5 * scale) * k), 1, 1).data;
        row.push(px[0] >= 200 && px[1] <= 80 && px[2] <= 80 ? 'ON' : 'OFF');
      }
      out.push(row);
    }
    return out;
  }, { scale, rows });
}
const CANVAS_ROWS = [
  [0, [2.5, 6.5, 10.5]],
  [1, [4, 9, 10.3, 11.6, 12.9, 14.2, 16.6, 21.6]],
  [2, [4, 9, 10.3, 11.6, 12.9, 14.2, 19.2, 24.2]],
];
const CANVAS_WANT = [
  ['ON', 'OFF', 'ON'],
  ['ON', 'OFF', 'ON', 'OFF', 'ON', 'ON', 'ON', 'OFF'],
  ['ON', 'OFF', 'ON', 'OFF', 'ON', 'OFF', 'ON', 'OFF'],
];
async function canvasCheck(page, scale, x2) {
  const f = await fresh(page);
  await load(page, fixCanvas(scale, x2, f.UI0, f.GRID0));
  eq(dashes((await S(page)).shapes), ['dashed', 'dashdot', 'dashdotdot'], '読込後の c0/c1/c2 の dash(入力の前提)');
  eq(await samplePixels(page, scale, CANVAS_ROWS), CANVAS_WANT, `scale ${scale} x2 ${x2} の ON/OFF`);
}

// ---------- チェック登録 ----------
const checks = [];
const LT = (id, name, fn) => checks.push({ id, name, fn });

LT('LT-01', '線種/新線種はJSON読込後も保持されversionは1のまま', async ({ page }) => {
  const f = await fresh(page);
  await load(page, fixLT());
  const d = await D(page);
  eq(dashes(tShapes(d)), T_DASHES, 'shapes の dash');
  eq(dashes(d.layers), ['dashdot', 'solid'], 'layers の dash');
  eq(byId(d.shapes, 't6').byLayer, 7, 't6.byLayer');
  eq(d.version, 1, 'version');
  eq(Object.keys(d).sort(), f.keys, 'トップレベルのキー集合');
  eq(Object.keys(byId(d.shapes, 't4')).sort(),
    ['dash', 'dashOffset', 'fill', 'id', 'layer', 'lineCap', 'lineJoin', 'miterLimit', 'rot', 'stroke', 'strokeWidth', 'type', 'x1', 'x2', 'y1', 'y2'], 't4 のキー');
});

LT('LT-02', '線種/既定様式の新線種は保存されプロパティ欄に表示される', async ({ page }) => {
  const f = await fresh(page);
  await load(page, { ...fixLT(), style: { ...f.STYLE0, dash: 'dashdotdot' } });
  eq((await D(page)).style.dash, 'dashdotdot', 'dumpJSON().style.dash');
  eq(await page.evaluate(() => document.getElementById('pDash').value), 'dashdotdot', '#pDash.value');
});

LT('LT-03', '線種/不正な線種は図形もレイヤーも実線になる', async ({ page }) => {
  for (const bad of ['zigzag', 'DASHDOT', 'dash-dot', 'center', ' dashdot', 'dashdot ', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 3, null, ['dashdot'], {}]) {
    const f = fixLT();
    byId(f.shapes, 't4').dash = bad;
    byId(f.layers, 'L1').dash = bad;
    await load(page, f);
    const d = await D(page);
    const st = byId(d.shapes, 't4'), l1 = byId(d.layers, 'L1'), t6 = byId(d.shapes, 't6'), t5 = byId(d.shapes, 't5');
    eq(st.dash, 'solid', `t4.dash (入力 ${canon(bad)})`);
    eq(l1.dash, 'solid', `L1.dash (入力 ${canon(bad)})`);
    eq([t6.dash, t6.byLayer], ['solid', 7], `t6 の dash・byLayer (入力 ${canon(bad)})`);
    eq(t5.dash, 'dashdotdot', `t5.dash (入力 ${canon(bad)})`);
  }
});

LT('LT-04', '線種/不正な既定線種は新規ページでは実線・有効値の後では直前の値を保つ', async ({ page }) => {
  const f = await fresh(page);
  const withDash = dash => ({ ...fixEmpty(), style: { ...f.STYLE0, dash } });
  const pdash = () => page.evaluate(() => document.getElementById('pDash').value);
  await load(page, withDash('zigzag'));
  eq((await D(page)).style.dash, 'solid', '(1) 新規ページで不正値');
  await load(page, withDash('dashdot'));
  eq((await D(page)).style.dash, 'dashdot', '(2) 有効値を読込んだ直後');
  await load(page, withDash('constructor'));
  eq((await D(page)).style.dash, 'dashdot', '(2) 有効値の後に不正値');
  eq(await pdash(), 'dashdot', '(2) #pDash.value');
  await load(page, fixEmpty());
  eq((await D(page)).style.dash, 'dashdot', '(3) style キーなし');
});

LT('LT-05', '線種/実行時に線種が壊れても書き出しは実線として扱い例外を出さない', async ({ page }) => {
  await load(page, fixLT());
  const r = await page.evaluate(() => {
    try {
      window.SimpleCAD.state.shapes[3].dash = 'constructor';
      window.SimpleCAD.draw();
      return { svg: window.SimpleCAD.buildSVGString(), dxf: window.SimpleCAD.buildDXF() };
    } catch (e) { return { error: String(e && e.message) }; }
  });
  ok(!r.error, '例外なし: ' + r.error);
  const tags = svgLines(r.svg);
  eq(tags.length, 6, 'line 要素数');
  eq(dasharrayOf(tags[3]), null, '4 番目の SVG line の stroke-dasharray');
  eq(dasharrayOf(tags[4]), '8,2,0.6,2,0.6,2', '5 番目の SVG line の stroke-dasharray');
  const lines = entLines(r.dxf);
  eq(lines.length, 6, 'DXF の LINE 数');
  eq(recGet(lines[3], 6), 'CONTINUOUS', '4 番目の DXF LINE のコード 6');
  eq(recGet(lines[4], 6), 'DIVIDE', '5 番目の DXF LINE のコード 6');
});

LT('LT-06', '線種/JSON保存→読込の往復で線種が一致する', async ({ page }) => {
  await load(page, fixLT());
  const j = await D(page);
  eq(dashes(tShapes(j)), T_DASHES, '保存 JSON の shapes の dash(入力の前提)');
  eq(dashes(j.layers), ['dashdot', 'solid'], '保存 JSON の layers の dash(入力の前提)');
  await load(page, fixEmpty());
  await page.evaluate(o => window.SimpleCAD.loadJSON(o), JSON.parse(JSON.stringify(j)));
  const j2 = await D(page);
  eq(j2.layers, j.layers, 'layers');
  eq(j2.shapes, j.shapes, 'shapes');
});

LT('LT-07', '線種/自動保存と復元で新線種が保たれる', async ({ page }) => {
  const f = await fresh(page);
  await load(page, { ...fixLT(), style: { ...f.STYLE0, dash: 'dashdot' } });
  const before = await D(page);
  await page.evaluate(() => window.SimpleCAD.saveNow());
  const j = await page.evaluate(() => JSON.parse(localStorage.getItem('simplecad.autosave.v1')));
  eq(j.version, 1, '保存 JSON の version');
  eq(dashes(tShapes(j)), T_DASHES, '保存 JSON の shapes の dash 列');
  eq(j.layers[0].dash, 'dashdot', '保存 JSON の layers[0].dash');
  eq(j.style.dash, 'dashdot', '保存 JSON の style.dash');
  await page.evaluate(() => window.SimpleCAD.reloadFromStore());
  const st = await S(page);
  eq(st.layers, before.layers, '復元後の layers');
  eq(st.shapes, before.shapes, '復元後の shapes');
  eq(await page.evaluate(() => window.SimpleCAD.state.style.dash), 'dashdot', '復元後の state.style.dash');
});

LT('LT-08', '線種/レイヤー線種の変更は1回のundoとredoでレイヤー準拠図形ごと戻る', async ({ page }) => {
  await load(page, fixLT());
  const r = await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { dash: 'dashdotdot' }));
  eq(r, true, 'setStyle の戻り値');
  let st = await S(page);
  eq([byId(st.layers, 'L1').dash, byId(st.shapes, 't6').dash, byId(st.shapes, 't4').dash], ['dashdotdot', 'dashdotdot', 'dashdot'], '変更後の L1/t6/t4');
  await page.evaluate(() => window.SimpleCAD.undo());
  st = await S(page);
  eq([byId(st.layers, 'L1').dash, byId(st.shapes, 't6').dash], ['dashdot', 'dashdot'], 'undo 後の L1/t6');
  await page.evaluate(() => window.SimpleCAD.redo());
  st = await S(page);
  eq([byId(st.layers, 'L1').dash, byId(st.shapes, 't6').dash], ['dashdotdot', 'dashdotdot'], 'redo 後の L1/t6');
});

LT('LT-09', '線種/貼り付けと複製は新線種を保持する', async ({ page }) => {
  await load(page, fixLT());
  const b0 = await ids(page);
  await page.evaluate(() => { window.SimpleCAD.select('t5'); window.SimpleCAD.editAPI.copy(); window.SimpleCAD.editAPI.paste(); });
  const pasted = await newShapes(page, b0);
  const b1 = await ids(page);
  await page.evaluate(() => { window.SimpleCAD.select('t4'); window.SimpleCAD.editAPI.duplicate(); });
  const duped = await newShapes(page, b1);
  eq((await S(page)).shapes.length, 8, '図形数');
  eq(pasted.length, 1, '貼り付けで増えた図形数');
  eq(duped.length, 1, '複製で増えた図形数');
  eq(pasted[0].dash, 'dashdotdot', '貼り付け図形の dash');
  eq(duped[0].dash, 'dashdot', '複製図形の dash');
});

LT('LT-10', '線種/新線種の図形は正規化のたびに作り直されない', async ({ page }) => {
  await load(page, fixLT());
  const r = await page.evaluate(() => {
    const S = window.SimpleCAD;
    const a = S.state.shapes[3], b = S.state.shapes[1];
    const pre = [a.dash, b.dash];
    S.layerAPI.ensure(); S.draw(); S.dumpJSON();
    return { pre, same: [S.state.shapes[3] === a, S.state.shapes[1] === b] };
  });
  eq(r.pre, ['dashdot', 'dashed'], '操作前の state.shapes[3] / [1] の dash(入力の前提)');
  eq(r.same, [true, true], 'state.shapes[3] === a / state.shapes[1] === b');
});

LT('LT-11', '線種/SVGは線種ごとに定めたdasharrayを出力する', async ({ page }) => {
  const f = fixLT();
  byId(f.shapes, 't4').dashOffset = 2.5;
  await load(page, f);
  const tags = svgLines(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  eq(tags.length, 6, 'line 要素数');
  eq(tags.map(dasharrayOf), SVG_DA_T, 'stroke-dasharray');
  const offs = tags.map(dashoffsetOf);
  ok(offs[3] !== null && Number(offs[3]) === 2.5, '4 番目の stroke-dashoffset は 2.5: ' + offs[3]);
  eq([0, 1, 2, 4, 5].map(i => offs[i]), [null, null, null, null, null], '他の 5 要素の stroke-dashoffset');
});

LT('LT-12', '線種/寸法は鎖線を指定されても実線で出力される', async ({ page }) => {
  const f = fixLT();
  f.shapes = [{ id: 'd1', type: 'dim', layer: 'L2', x1: 0, y1: 0, x2: 100, y2: 0, stroke: '#000000', strokeWidth: 2, dash: 'dashdot', ...LINE_COMMON }];
  f.nextId = 2;
  await load(page, f);
  const r = await page.evaluate(() => ({ dash: window.SimpleCAD.state.shapes[0].dash, svg: window.SimpleCAD.buildSVGString(), dxf: window.SimpleCAD.buildDXF() }));
  eq(r.dash, 'dashdot', 'state.shapes[0].dash(値は保持)');
  ok(!r.svg.includes('stroke-dasharray'), 'SVG 全体に stroke-dasharray を含まない');
  const codes6 = entSection(r.dxf).flatMap(rec => recAll(rec, 6));
  ok(codes6.length >= 1, 'DXF の ENTITIES にコード 6 が 1 個以上ある');
  eq(codes6.filter(v => v !== 'CONTINUOUS'), [], 'コード 6 のうち CONTINUOUS 以外');
});

LT('LT-13', '線種/キャンバスは破線・一点鎖線・二点鎖線を定めた周期で描く', async ({ page }) => {
  await canvasCheck(page, 10, 60);
});

LT('LT-14', '線種/キャンバスの鎖線は拡大しても同じworld位置で切れる', async ({ page }) => {
  await canvasCheck(page, 20, 30);
});

LT('LT-15', '線種/DXFのLTYPE表は5線種をパターン付きで定義する', async ({ page }) => {
  await load(page, fixLT());
  const dxf = await page.evaluate(() => window.SimpleCAD.buildDXF());
  const table = dxfRecords(dxf).find(r => r.section === 'TABLES' && r.type === 'TABLE' && recGet(r, 2) === 'LTYPE');
  ok(table, 'TABLE(2=LTYPE) がある');
  eq(recGet(table, 70), '5', 'LTYPE 表の 70');
  const recs = ltypeRecs(dxf);
  eq(recs.map(r => recGet(r, 2)), ['CONTINUOUS', 'DASHED', 'DOTTED', 'DASHDOT', 'DIVIDE'], 'LTYPE レコードの 2');
  eq(recs.map(r => recGet(r, 72)), ['65', '65', '65', '65', '65'], '各レコードの 72');
  const want = {
    DASHED: [['5.0000', '-3.0000'], '2', '8.0000'],
    DOTTED: [['0.0000', '-2.0000'], '2', '2.0000'],
    DASHDOT: [['8.0000', '-2.0000', '0.0000', '-2.0000'], '4', '12.0000'],
    DIVIDE: [['8.0000', '-2.0000', '0.0000', '-2.0000', '0.0000', '-2.0000'], '6', '14.0000'],
  };
  for (const r of recs) {
    const n = recGet(r, 2);
    if (!want[n]) continue;
    eq([recAll(r, 49), recGet(r, 73), recGet(r, 40)], want[n], n + ' の 49 列 / 73 / 40');
  }
});

LT('LT-16', '線種/DXFのエンティティとレイヤーは新線種名を出力する', async ({ page }) => {
  await load(page, fixLT());
  const dxf = await page.evaluate(() => window.SimpleCAD.buildDXF());
  eq(entLines(dxf).map(r => recGet(r, 6)), ['CONTINUOUS', 'DASHED', 'DOTTED', 'DASHDOT', 'DIVIDE', 'BYLAYER'], 'LINE のコード 6');
  eq(recGet(layerRec(dxf, 'AXIS'), 6), 'DASHDOT', 'LAYER AXIS の 6');
  eq(recGet(layerRec(dxf, 'OTHER'), 6), 'CONTINUOUS', 'LAYER OTHER の 6');
  const defined = ltypeRecs(dxf).map(r => recGet(r, 2));
  const used = dxfRecords(dxf).filter(r => (r.section === 'ENTITIES' && r.type !== 'SECTION') || (r.section === 'TABLES' && r.type === 'LAYER')).flatMap(r => recAll(r, 6));
  eq(used.filter(v => v !== 'BYLAYER' && !defined.includes(v)), [], 'LTYPE 表に定義がないコード 6 の値');
});

LT('LT-17', '線種/DXF読込は線種名を5線種へ写像する', async ({ page }) => {
  const cases = [
    ...['CENTER', 'CENTER2', 'CENTERX2', 'CENTRE', 'DASHDOT', 'DASHDOT2', 'DASHDOTX2', 'dashdot'].map(n => [n, 'dashdot']),
    ...['PHANTOM', 'PHANTOM2', 'PHANTOMX2', 'DIVIDE', 'DIVIDE2', 'DIVIDEX2', 'DASHDOTDOT'].map(n => [n, 'dashdotdot']),
    ...['DASHED', 'DASHED2', 'DASHEDX2', 'HIDDEN', 'HIDDEN2'].map(n => [n, 'dashed']),
    ...['DOT', 'DOT2', 'DOTTED'].map(n => [n, 'dotted']),
    ...['CONTINUOUS', 'Continuous', 'SOLID', 'BORDER', 'ACAD_ISO10W100', 'BYLAYER', null].map(n => [n, 'solid']),
  ];
  const got = await page.evaluate(texts => texts.map(t => window.SimpleCAD.parseDXF(t)[0].dash), cases.map(c => dxfName(c[0])));
  const bad = cases.map((c, i) => [c[0], c[1], got[i]]).filter(x => x[1] !== x[2]);
  eq(bad, [], '期待と異なる [名前, 期待, 実測]');
});

LT('LT-18', '線種/DXF読込は名前で決まらない線種をパターンから分類する', async ({ page }) => {
  const cases = [
    ['ZZ', [5, -3], 'dashed'],
    ['ZZ', [0, -2], 'dotted'],
    ['ZZ', [12.7, -6.35, 0, -6.35], 'dashdot'],
    ['ZZ', [12.7, -6.35, 0, -6.35, 0, -6.35], 'dashdotdot'],
    ['ZZ', [31.75, -6.35, 6.35, -6.35], 'dashdot'],
    ['ZZ', [31.75, -6.35, 6.35, -6.35, 6.35, -6.35], 'dashdotdot'],
    ['ZZ', [12.7, -6.35, 12.7, -6.35, 0, -6.35], 'dashdot'],
    ['ZZ', [12, -3, 12, -3], 'dashed'],
    ['ZZ', [24, -3, 0, -3, 0, -3, 0, -3], 'dashdotdot'],
    ['ZZ', [5], 'solid'],
    ['ZZ', [], 'solid'],
    ['DASHED', [8, -2, 0, -2], 'dashed'],
    ['CENTER', [5, -3], 'dashdot'],
    ['BORDER', [12.7, -6.35, 12.7, -6.35, 0, -6.35], 'dashdot'],
    ['ACAD_ISO10W100', [12, -3, 0, -3], 'dashdot'],
  ];
  const got = await page.evaluate(texts => texts.map(t => window.SimpleCAD.parseDXF(t)[0].dash), cases.map(c => dxfPat(c[0], c[1])));
  const bad = cases.map((c, i) => [c[0], c[1], c[2], got[i]]).filter(x => x[2] !== x[3]);
  eq(bad, [], '期待と異なる [名前, パターン, 期待, 実測]');
});

LT('LT-19', '線種/DXF読込でレイヤーの鎖線がレイヤー様式になり図形が準拠する', async ({ page }) => {
  await load(page, fixEmpty());
  await page.evaluate(t => window.SimpleCAD.importVector(t, 'dxf'), dxfLayer());
  const st = await S(page);
  const L = st.layers.find(l => l.name === 'AXIS');
  ok(L, 'レイヤー AXIS がある');
  eq([String(L.stroke).toLowerCase(), L.strokeWidth, L.dash], ['#ff0000', 1.5, 'dashdot'], 'AXIS の様式');
  eq(st.shapes.length, 3, '増えた図形数');
  const at = a => st.shapes.find(s => Math.abs(Math.abs(s.y1) - a) < 1e-6);
  const e = [at(0), at(20), at(40)];
  ok(e[0] && e[1] && e[2], '|y1| = 0/20/40 の図形がある');
  eq(e.map(s => s.layer), [L.id, L.id, L.id], '3 図形の layer');
  eq(e.map(s => [s.dash, s.byLayer]), [['dashdot', 7], ['dashdotdot', 3], ['dashdot', 7]], 'e1/e2/e3 の [dash, byLayer]');
});

LT('LT-20', '線種/DXF書出→読込の往復で5線種とレイヤー線種が保たれる', async ({ page }) => {
  await load(page, fixLT());
  const t = await page.evaluate(() => window.SimpleCAD.buildDXF());
  await load(page, fixEmpty());
  const b0 = await ids(page);
  await page.evaluate(t => window.SimpleCAD.importVector(t, 'dxf'), t);
  const added = (await newShapes(page, b0)).sort((a, b) => Math.abs(a.y1) - Math.abs(b.y1));
  eq(added.length, 6, '増えた図形数');
  eq(dashes(added), T_DASHES, '|y1| 昇順の dash');
  const st = await S(page);
  const axis = st.layers.find(l => l.name === 'AXIS'), other = st.layers.find(l => l.name === 'OTHER');
  ok(axis && other, 'レイヤー AXIS / OTHER がある');
  eq([axis.dash, other.dash], ['dashdot', 'solid'], 'AXIS / OTHER の dash');
  const last = added[5];
  ok(Math.abs(Math.abs(last.y1) - 100) < 1e-6, '最後の図形は |y1|=100: ' + last.y1);
  eq(last.layer, axis.id, '|y1|=100 の図形の layer');
  eq((last.byLayer || 0) & 4, 4, '|y1|=100 の図形の byLayer & 4');
});

LT('LT-21', '線種/SVG書出→読込の往復で5線種が保たれる', async ({ page }) => {
  await load(page, fixLT());
  const r = await page.evaluate(() => { const s = window.SimpleCAD.buildSVGString(); return JSON.parse(JSON.stringify(window.SimpleCAD.parseSVG(s))); });
  eq(r.length, 6, '図形数');
  eq(r.map(s => s.type), ['line', 'line', 'line', 'line', 'line', 'line'], 'type');
  eq(dashes(r), T_DASHES, 'dash');
});

LT('LT-22', '線種/SVG読込はdasharrayの長短から鎖線を判定する', async ({ page }) => {
  const cases = [['8,2,1,2', 'dashdot'], ['10 3 2 3 2 3', 'dashdotdot'], ['5,3,5,3', 'dashed'], ['0.6,2,0.6,2', 'dotted'], ['5,3', 'dashed'], ['0.6 2', 'dotted'], ['5,3,1', 'dashed'], ['none', 'solid']];
  const got = await page.evaluate(texts => texts.map(t => window.SimpleCAD.parseSVG(t)[0].dash), cases.map(c => svgDash(c[0])));
  const bad = cases.map((c, i) => [c[0], c[1], got[i]]).filter(x => x[1] !== x[2]);
  eq(bad, [], '期待と異なる [D, 期待, 実測]');
});

LT('LT-23', '線種/プロパティの線種選択肢は5種類', async ({ page }) => {
  const r = await page.evaluate(() => Array.from(document.getElementById('pDash').options).map(o => [o.value, o.textContent.trim()]));
  eq(r.map(x => x[0]), DASH5, 'option の値');
  eq(r.map(x => x[1]), DASH5_LABELS, 'option の表示');
});

LT('LT-24', '線種/プロパティで選んだ一点鎖線が既定様式になり作図した線に付く', async ({ page }) => {
  await load(page, fixEmpty());
  await setPDash(page, 'dashdot');
  eq((await D(page)).style.dash, 'dashdot', '発火後の dumpJSON().style.dash');
  const before = await ids(page);
  await page.evaluate(() => window.SimpleCAD.setTool('line'));
  await drag(page, 300, 300, 450, 360);
  const added = await newShapes(page, before);
  eq(added.length, 1, '増えた図形数');
  eq([added[0].type, added[0].dash], ['line', 'dashdot'], '増えた図形の type / dash');
});

LT('LT-25', '線種/選択へ適用で二点鎖線が付き1回のundoで戻る', async ({ page }) => {
  await load(page, fixLT());
  await page.evaluate(() => window.SimpleCAD.select('t1'));
  await setPDash(page, 'dashdotdot');
  await domClick(page, '#btnApply');
  let st = await S(page);
  eq([byId(st.shapes, 't1').dash, byId(st.shapes, 't2').dash], ['dashdotdot', 'dashed'], '適用後の t1/t2');
  await page.evaluate(() => window.SimpleCAD.undo());
  st = await S(page);
  eq(byId(st.shapes, 't1').dash, 'solid', 'undo 後の t1.dash');
});

const ldashInfo = (page, name) => page.evaluate(name => {
  const el = document.querySelector(`select.ldash[aria-label="${name}の線種"]`);
  if (!el) return null;
  return { aria: el.getAttribute('aria-label'), value: el.value, options: Array.from(el.options).map(o => o.value), labels: Array.from(el.options).map(o => o.textContent.trim()) };
}, name);
LT('LT-26', '線種/レイヤー行の線種選択肢は5種類で現在値を表示する', async ({ page }) => {
  await load(page, fixLT());
  await page.evaluate(() => window.SimpleCAD.layerAPI.render());
  eq(await ldashInfo(page, 'AXIS'), { aria: 'AXISの線種', value: 'dashdot', options: DASH5, labels: DASH5_LABELS }, 'AXIS の行');
  eq(await ldashInfo(page, 'OTHER'), { aria: 'OTHERの線種', value: 'solid', options: DASH5, labels: DASH5_LABELS }, 'OTHER の行');
});

LT('LT-27', '線種/レイヤー行で二点鎖線へ変えると1履歴でレイヤー準拠図形へ反映される', async ({ page }) => {
  await load(page, fixLT());
  await page.evaluate(() => window.SimpleCAD.layerAPI.render());
  await page.evaluate(() => {
    const el = document.querySelector('select.ldash[aria-label="AXISの線種"]');
    if (!el) throw new Error('AXIS の .ldash がない');
    el.value = 'dashdotdot'; el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  let st = await S(page);
  eq([byId(st.layers, 'L1').dash, byId(st.shapes, 't6').dash, byId(st.shapes, 't4').dash], ['dashdotdot', 'dashdotdot', 'dashdot'], '発火後の L1/t6/t4');
  await page.evaluate(() => window.SimpleCAD.undo());
  st = await S(page);
  eq([byId(st.layers, 'L1').dash, byId(st.shapes, 't6').dash], ['dashdot', 'dashdot'], 'undo 1 回後の L1/t6');
});

LT('LT-28', '線種/setStyleは不正な線種と無変更をfalseにし新線種を受け付ける', async ({ page }) => {
  await load(page, fixLT());
  const r = await page.evaluate(() => {
    const api = window.SimpleCAD.layerAPI;
    return [api.setStyle('L1', { dash: 'center' }), api.setStyle('L1', { dash: 'dashdot' }), api.setStyle('L2', { dash: 'dashdot' })];
  });
  eq(r, [false, false, true], 'setStyle の戻り値');
  const st = await S(page);
  eq([byId(st.layers, 'L1').dash, byId(st.layers, 'L2').dash], ['dashdot', 'dashdot'], 'L1/L2 の dash');
});

LT('LT-29', 'サイズ/index.htmlは768KiB以下', () => {
  const r = spawnSync('node', ['test/sizecheck.mjs'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('終了コード ' + r.status + ': ' + String(r.stdout || '').trim().split('\n').slice(-3).join(' / ') + String(r.stderr || '').slice(0, 200));
});

LT('LT-31', '線種/配列メソッドが壊れていても鎖線の読込・描画・書き出しが動く', async ({ page }) => {
  await load(page, fixLT());
  const input = { dxf: dxfPat('ZZ', [8, -2, 0, -2, 0, -2]), svg: svgDash('8,2,0.6,2') };
  // HOSTILE: 差し替え中は map/filter/includes/some/every をこの関数内で使わない。結果は文字列で持ち出し、復元後に解析する
  const raw = await page.evaluate(inp => {
    const P = Array.prototype, names = ['map', 'filter', 'includes', 'some', 'every'];
    const orig = {};
    for (const n of names) orig[n] = P[n];
    const out = { errors: '', a: '', b: '', s: '', t: '' };
    try {
      for (const n of names) P[n] = function () { throw new Error('HOSTILE:' + n); };
      const S = window.SimpleCAD;
      try { out.a = String(S.parseDXF(inp.dxf)[0].dash); } catch (e) { out.errors += 'parseDXF:' + String(e && e.message) + ';'; }
      try { out.b = String(S.parseSVG(inp.svg)[0].dash); } catch (e) { out.errors += 'parseSVG:' + String(e && e.message) + ';'; }
      try { S.draw(); } catch (e) { out.errors += 'draw:' + String(e && e.message) + ';'; }
      try { out.s = S.buildSVGString(); } catch (e) { out.errors += 'buildSVGString:' + String(e && e.message) + ';'; }
      try { out.t = S.buildDXF(); } catch (e) { out.errors += 'buildDXF:' + String(e && e.message) + ';'; }
    } finally {
      for (const n of names) P[n] = orig[n];
    }
    return out;
  }, input);
  eq(raw.errors, '', '5 つの呼び出しの例外');
  eq(raw.a, 'dashdotdot', 'a(DXF パターン分類)');
  eq(raw.b, 'dashdot', 'b(SVG 読込)');
  const tags = svgLines(raw.s);
  eq(tags.length, 6, 'SVG の line 要素数');
  eq(tags.map(dasharrayOf), SVG_DA_T, 'SVG の stroke-dasharray');
  eq(entLines(raw.t).map(r => recGet(r, 6)), ['CONTINUOUS', 'DASHED', 'DOTTED', 'DASHDOT', 'DIVIDE', 'BYLAYER'], 'DXF の LINE のコード 6');
});

LT('LT-32', '線種/線以外の図形も二点鎖線をSVGとDXFへ出力し文字には付かない', async ({ page }) => {
  await load(page, fixEmpty());
  const b0 = await ids(page);
  const r = await page.evaluate(({ svg, dxf }) => {
    const S = window.SimpleCAD;
    S.importVector(svg, 'svg'); S.importVector(dxf, 'dxf');
    return { svg: S.buildSVGString(), dxf: S.buildDXF() };
  }, { svg: svgShapes(), dxf: dxfArc() });
  const added = await newShapes(page, b0);
  eq(added.length, 8, '増えた図形数');
  const count = (list, f) => list.filter(f).length;
  eq(added.map(s => s.type).sort(), ['arc', 'circle', 'ellipse', 'polyline', 'polyline', 'polyline', 'rect', 'text'], 'type の内訳');
  eq(count(added, s => s.type === 'polyline' && s.closed), 1, 'closed な polyline の数');
  eq(dashes(added).filter(d => d !== 'dashdotdot'), [], 'dash が dashdotdot でない図形');
  const withDa = [...r.svg.matchAll(/<([a-zA-Z]+)\b[^>]*\sstroke-dasharray="([^"]*)"[^>]*>/g)].map(m => [m[1], m[2]]);
  eq(withDa.length, 7, 'stroke-dasharray を持つ要素数');
  const tagCount = {}; for (const [t] of withDa) tagCount[t] = (tagCount[t] || 0) + 1;
  eq(tagCount, { rect: 1, circle: 1, ellipse: 1, polyline: 2, polygon: 1, path: 1 }, 'タグの内訳');
  eq(withDa.map(x => x[1]).filter(v => v !== '8,2,0.6,2,0.6,2'), [], '値が 8,2,0.6,2,0.6,2 でない要素');
  const texts = r.svg.match(/<text\b[^>]*>/g) || [];
  ok(texts.length >= 1, '<text> 要素が 1 個以上ある');
  eq(texts.filter(t => t.includes('stroke-dasharray')).length, 0, 'stroke-dasharray を持つ <text>');
  const ents = entSection(r.dxf);
  const kinds = {}; for (const e of ents) kinds[e.type] = (kinds[e.type] || 0) + 1;
  eq(kinds, { LWPOLYLINE: 4, CIRCLE: 1, ELLIPSE: 1, ARC: 1, TEXT: 1 }, 'ENTITIES の種別内訳');
  eq(ents.map(e => recGet(e, 6)), Array(8).fill('DIVIDE'), '8 個すべてのコード 6');
});

LT('LT-33', 'サンプル/機械部品の中心線レイヤーは一点鎖線で他のサンプルの線種は変わらない', async ({ page }) => {
  const dashOf = async id => {
    await page.evaluate(i => window.SimpleCAD.loadJSON(window.SimpleCAD.sampleAPI.data(i)), id);
    return await D(page);
  };
  const layerDash = (d, name) => { const l = d.layers.find(x => x.name === name); if (!l) throw new Error(`レイヤー ${name} がない`); return l; };
  const flange = await dashOf('flange');
  const axis = layerDash(flange, '中心線');
  eq(axis.dash, 'dashdot', 'flange の 中心線');
  const onAxis = flange.shapes.filter(s => s.layer === axis.id);
  ok(onAxis.length >= 1, '中心線レイヤー上の図形が 1 個以上ある');
  eq(onAxis.map(s => [s.dash, s.byLayer]).filter(x => x[0] !== 'dashdot' || x[1] !== 7), [], '中心線レイヤー上で dashdot・byLayer 7 でない図形');
  eq([layerDash(flange, '外形').dash, layerDash(flange, '寸法').dash], ['solid', 'solid'], 'flange の 外形 / 寸法');
  const net = await dashOf('net');
  eq([layerDash(net, '折り線').dash, layerDash(net, '切り線').dash], ['dashed', 'solid'], 'net の 折り線 / 切り線');
  const floor = await dashOf('floor');
  eq([layerDash(floor, '壁').dash, layerDash(floor, '建具').dash, layerDash(floor, '家具').dash], ['solid', 'dotted', 'dashed'], 'floor の 壁 / 建具 / 家具');
  const small = await page.evaluate(() => { const el = document.querySelector('[data-sample="flange"] small'); return el ? el.textContent : null; });
  ok(small !== null, '[data-sample="flange"] small がある');
  ok(small.includes('一点鎖線'), '説明文に「一点鎖線」を含む: ' + small);
  ok(!small.includes('破線'), '説明文に「破線」を含まない: ' + small);
});

// ---------- 実行 ----------
const withTimeout = (p, ms, id) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${id}: タイムアウト ${ms}ms`)), ms))]);
const browser = await chromium.launch();
let pass = 0, fail = 0, skipped = 0;
for (const c of checks) {
  const title = `${c.id} ${c.name}`;
  if (SKIP.has(c.id)) { skipped++; console.log(`⏭  ${title} (ACCEPTANCE_SKIP)`); continue; }
  const useBrowser = c.fn.length > 0; // ゲート系(子プロセス)はページ不要
  let ctx = null;
  try {
    const arg = {};
    if (useBrowser) {
      ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      page.on('dialog', d => d.accept());
      await page.goto(url);
      await page.waitForFunction(() => window.SimpleCAD && typeof window.SimpleCAD.shapeCount === 'function', null, { timeout: 10000 });
      await page.evaluate(() => { window.SimpleCAD.clearAll(); window.SimpleCAD.onboardAPI.dismiss(false); }); // 初回案内カードを隠す(フラグは保存しない)
      arg.page = page;
    }
    await withTimeout(c.fn(arg), c.timeoutMs || 120000, c.id);
    pass++; console.log(`✅ ${title}`);
  } catch (e) {
    fail++; console.log(`❌ ${title} — ${String(e && e.message || e).split('\n')[0].slice(0, 400)}`);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}
await browser.close();
console.log(`\n合計: ${pass} passed, ${fail} failed${skipped ? `, ${skipped} skipped` : ''} (全 ${checks.length} 件)`);
// gate.py が読む pytest 形式の要約行
console.log(`=== ${[fail ? `${fail} failed` : '', pass ? `${pass} passed` : '', skipped ? `${skipped} skipped` : ''].filter(Boolean).join(', ') || 'no tests ran'} in ${(process.uptime()).toFixed(2)}s ===`);
process.exit(fail === 0 ? 0 : 1);
