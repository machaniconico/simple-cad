// レイヤー既定様式と ByLayer(レイヤー準拠) 受け入れテスト (R3 / AC-01..AC-79)
// 仕様: .omc/plans/layer-style-spec.md §10。AC-67 は .omc/plans/layer-style-diffguard.mjs(マージ前ゲート専用)。実装者は編集禁止(誤りは基準作成側へ差し戻す)。
// 実行: node test/acceptance/layer-style.mjs
// 各チェックは独立したブラウザコンテキスト(localStorage も別)で実行し、1 件の失敗/例外が他に波及しない。
// ACCEPTANCE_SKIP=AC-69 のようにカンマ区切りで指定すると、その AC は SKIP として扱う(失敗にも成功にも数えない)。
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
const sty = s => {
  if (!s) throw new Error('図形が見つからない');
  return [String(s.stroke).toLowerCase(), s.strokeWidth, s.dash];
};
function expectSty(s, label, stroke, w, dash) { eq(sty(s), [stroke, w, dash], label); }
const hasKey = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const KEYS7 = ['dash', 'id', 'locked', 'name', 'stroke', 'strokeWidth', 'visible'];

// ---------- フィクスチャ ----------
const LINE_COMMON = { fill: null, dashOffset: 0, lineCap: 'round', lineJoin: 'round', miterLimit: 4, rot: 0 };
const ln = (id, layer, y, stroke, strokeWidth, dash, extra = {}) =>
  ({ id, type: 'line', layer, x1: 0, y1: y, x2: 100, y2: y, stroke, strokeWidth, dash, ...LINE_COMMON, ...extra });
const LY = (id, name, extra = {}) => ({ id, name, visible: true, locked: false, ...extra });

const fixOld = () => ({
  layers: [LY('L1', 'WALL'), LY('L2', 'FURN')],
  activeLayer: 'L1', nextId: 3, nextLayerId: 3,
  shapes: [ln('s1', 'L1', 0, '#ff0000', 3, 'dashed'), ln('s2', 'L2', 20, '#0000ff', 1, 'solid')],
});
const fixNewLayers = () => [
  LY('L1', 'WALL', { stroke: '#ff0000', strokeWidth: 1.5, dash: 'dashed' }),
  LY('L2', 'FURN', { stroke: '#0000ff', strokeWidth: 0.5, dash: 'solid' }),
];
const fixNew = () => ({
  layers: fixNewLayers(),
  activeLayer: 'L1', nextId: 5, nextLayerId: 3,
  shapes: [
    ln('s1', 'L1', 0, '#ff0000', 1.5, 'dashed', { byLayer: 7 }),
    ln('s2', 'L1', 20, '#00aa00', 2, 'solid'),
    ln('s3', 'L1', 40, '#ff0000', 2, 'solid', { byLayer: 1 }),
    ln('s4', 'L2', 60, '#0000ff', 0.5, 'solid', { byLayer: 7 }),
  ],
});
const fixNewExplicit = () => {
  const f = fixNew();
  f.shapes = f.shapes.map(s => { const c = { ...s }; delete c.byLayer; return c; });
  return f;
};
const emptyProject = () => ({ layers: [LY('L1', 'レイヤー1')], activeLayer: 'L1', nextId: 1, nextLayerId: 2, shapes: [] });

// ---------- DXF 手書き ----------
const dxfText = pairs => pairs.flatMap(p => [String(p[0]), String(p[1])]).join('\n');
const lineEnt = (layer, y, extra = []) => [[0, 'LINE'], [8, layer], ...extra, [10, 0], [20, y], [11, 10], [21, y]];
function dxf1({ layerExtra = null, entities = null, blocks = null } = {}) {
  const layerRec = layerExtra || [[70, 0], [62, 1], [6, 'CONTINUOUS'], [370, 150]];
  const ents = entities || [
    ...lineEnt('WALL', 0),                                                    // e1
    ...lineEnt('WALL', 10, [[62, 256], [6, 'BYLAYER'], [370, -1]]),           // e2
    ...lineEnt('WALL', 20, [[62, 5], [6, 'BYLAYER'], [370, -1]]),             // e3
    ...lineEnt('WALL', 30, [[62, 256], [6, 'CONTINUOUS'], [370, 50]]),        // e4
  ];
  return dxfText([
    [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'],
    [0, 'LAYER'], [2, 'WALL'], ...layerRec,
    [0, 'ENDTAB'], [0, 'ENDSEC'],
    ...(blocks || []),
    [0, 'SECTION'], [2, 'ENTITIES'], ...ents, [0, 'ENDSEC'], [0, 'EOF'],
  ]);
}
const blockSection = () => [
  [0, 'SECTION'], [2, 'BLOCKS'],
  [0, 'BLOCK'], [8, 0], [2, 'B1'], [70, 0], [10, 0], [20, 0], [30, 0], [3, 'B1'],
  ...lineEnt('WALL', 0),
  [0, 'ENDBLK'], [8, 0],
  [0, 'ENDSEC'],
];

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
      if (value === 'ENDSEC') section = '';
    } else if (cur) {
      cur.pairs.push([code, value]);
      if (cur.type === 'SECTION' && code === '2') { section = value; cur.section = value; }
    }
  }
  return recs;
}
const recGet = (rec, code) => { const p = rec.pairs.find(x => x[0] === String(code)); return p ? p[1] : undefined; };
const recHas = (rec, code, value) => rec.pairs.some(p => p[0] === String(code) && p[1] === String(value));
const layerRec = (dxf, name) => {
  const r = dxfRecords(dxf).find(x => x.section === 'TABLES' && x.type === 'LAYER' && recGet(x, 2) === name);
  if (!r) throw new Error(`LAYER ${name} が出力にない`);
  return r;
};
const entSection = dxf => dxfRecords(dxf).filter(r => r.section === 'ENTITIES' && r.type !== 'SECTION');
const lineAt = (dxf, layer, absY) => {
  const r = entSection(dxf).find(x => x.type === 'LINE' && recGet(x, 8) === layer && Math.abs(parseFloat(recGet(x, 20)) - 0) === absY);
  if (!r) throw new Error(`LINE(8=${layer}, |y|=${absY}) が出力にない`);
  return r;
};
const pairsOf = r => r.pairs.map(p => p.join('='));

// SVG の <line> 要素(図形順)
const svgLines = svg => (svg.match(/<line [^>]*>/g) || []);
const normSvg = svg => svg.replace(/savedAt="[^"]*"/g, 'savedAt=""'); // 来歴メタデータの時刻のみ除外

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
const setPanel = (page, { stroke, width, dash, font }) => page.evaluate(p => {
  const set = (id, v, evs) => {
    const el = document.getElementById(id); if (!el) throw new Error('要素なし: #' + id);
    el.value = String(v); for (const e of evs) el.dispatchEvent(new Event(e, { bubbles: true }));
  };
  if (p.stroke !== undefined) set('pStroke', p.stroke, ['input', 'change']);
  if (p.width !== undefined) set('pWidth', p.width, ['input', 'change']);
  if (p.dash !== undefined) set('pDash', p.dash, ['input', 'change']);
  if (p.font !== undefined) set('pFont', p.font, ['input', 'change']);
}, { stroke, width, dash, font });
const setByLayerCheck = (page, on) => page.evaluate(on => {
  const el = document.getElementById('pByLayer'); if (!el) throw new Error('#pByLayer がない');
  if (el.checked !== on) el.click();
  if (el.checked !== on) throw new Error('#pByLayer を切り替えられない');
}, on);
const newShapes = async (page, beforeIds) => (await S(page)).shapes.filter(s => !beforeIds.includes(s.id));
const ids = async page => (await S(page)).shapes.map(s => s.id);
const layerByName = (st, name) => st.layers.find(l => l.name === name);
async function canvasBox(page) { const b = await (await page.$('#cv')).boundingBox(); return b; }
async function drag(page, x1, y1, x2, y2) {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + x1, box.y + y1);
  await page.mouse.down();
  await page.mouse.move(box.x + (x1 + x2) / 2, box.y + (y1 + y2) / 2);
  await page.mouse.move(box.x + x2, box.y + y2);
  await page.mouse.up();
}
async function clickAt(page, x, y) { const box = await canvasBox(page); await page.mouse.click(box.x + x, box.y + y); }

// FIX-NEW を読み込んだ状態が仕様どおりであること(様式が捨てられていないこと)の前提確認
async function assertFixNewLoaded(page) {
  const st = await S(page);
  expectSty(st.layers[0], 'FIX-NEW 読込後の L1', '#ff0000', 1.5, 'dashed');
  eq(byId(st.shapes, 's1').byLayer, 7, 'FIX-NEW 読込後の s1.byLayer');
}
// AC-12 の操作と期待値
const AC12_STYLE = { stroke: '#00ff00', strokeWidth: 5, dash: 'dotted' };
function expectAfterAc12(st) {
  expectSty(st.layers[0], 'L1 様式', '#00ff00', 5, 'dotted');
  expectSty(byId(st.shapes, 's1'), 'A', '#00ff00', 5, 'dotted');
  expectSty(byId(st.shapes, 's2'), 'B', '#00aa00', 2, 'solid');
  expectSty(byId(st.shapes, 's3'), 'C', '#00ff00', 2, 'solid');
  expectSty(byId(st.shapes, 's4'), 'D', '#0000ff', 0.5, 'solid');
  eq(['s1', 's2', 's3', 's4'].map(i => byId(st.shapes, i).byLayer), [7, undefined, 1, 7], 'byLayer');
}
function expectFixNewValues(st) {
  expectSty(st.layers[0], 'L1', '#ff0000', 1.5, 'dashed');
  expectSty(byId(st.shapes, 's1'), 'A', '#ff0000', 1.5, 'dashed');
  expectSty(byId(st.shapes, 's3'), 'C', '#ff0000', 2, 'solid');
}

// ---------- チェック登録 ----------
const checks = [];
const AC = (id, name, fn) => checks.push({ id, name, fn });
const NS = 'レイヤー様式/';

// ===== AC-01 .. AC-08: 旧JSON・互換 =====
AC('AC-01', NS + '旧JSON(様式なし)は読込後も図形の色・線幅・線種が変わらない', async ({ page }) => {
  await load(page, fixOld());
  const st = await S(page);
  expectSty(byId(st.shapes, 's1'), 's1', '#ff0000', 3, 'dashed');
  expectSty(byId(st.shapes, 's2'), 's2', '#0000ff', 1, 'solid');
  ok(st.shapes.length === 2 && st.shapes.every(s => !hasKey(s, 'byLayer')), '全図形に byLayer キーなし');
});
AC('AC-02', NS + '旧JSONのレイヤーは既定様式で補完される', async ({ page }) => {
  await load(page, fixOld());
  const st = await S(page);
  eq(st.layers.length, 2, 'レイヤー数');
  for (const l of st.layers) {
    expectSty(l, 'レイヤー ' + l.id, '#000000', 2, 'solid');
    eq(Object.keys(l).sort(), KEYS7, 'キー集合');
  }
});
AC('AC-03', NS + '旧JSONのSVG出力は明示様式のまま', async ({ page }) => {
  await load(page, fixOld());
  const tags = svgLines(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  eq(tags.length, 2, 'line 要素数');
  ok(tags[0].includes('stroke="#ff0000"') && tags[0].includes('stroke-width="3"') && tags[0].includes('stroke-dasharray="5,3"'), 's1 要素: ' + tags[0]);
  ok(tags[1].includes('stroke="#0000ff"') && tags[1].includes('stroke-width="1"') && !tags[1].includes('stroke-dasharray'), 's2 要素: ' + tags[1]);
});
AC('AC-04', NS + 'プロジェクトversionは1のまま', async ({ page }) => {
  const d0 = await D(page);
  await load(page, fixNew());
  await assertFixNewLoaded(page);
  const d1 = await D(page);
  eq([d0.version, d1.version], [1, 1], 'version');
  eq(d0.format, 'simplecad.project', 'format(新規ページ)');
  eq(d1.format, 'simplecad.project', 'format(FIX-NEW)');
  eq(Object.keys(d1).sort(), Object.keys(d0).sort(), 'トップレベルキー集合');
});
AC('AC-05', NS + '新JSONから新フィールドを除去しても同じSVGになる', async ({ page }) => {
  await load(page, fixNew());
  await assertFixNewLoaded(page);
  const svg1 = normSvg(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  const j = await D(page);
  for (const l of j.layers) { delete l.stroke; delete l.strokeWidth; delete l.dash; }
  for (const s of j.shapes) delete s.byLayer;
  await page.evaluate(o => window.SimpleCAD.loadJSON(o), j);
  const svg2 = normSvg(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  eq(svg1 === svg2, true, 'svg1 === svg2');
});
AC('AC-06', NS + 'ByLayer図形と同値の明示図形は同一SVGになる', async ({ page }) => {
  await load(page, fixNew());
  await assertFixNewLoaded(page);
  const a = normSvg(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  await load(page, fixNewExplicit());
  const b = normSvg(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  eq(a === b, true, 'SVG 完全一致');
});
AC('AC-07', NS + 'ByLayer図形と同値の明示図形はキャンバス画素が一致する', async ({ page }) => {
  const snap = async over => {
    await load(page, over);
    await page.evaluate(() => { window.SimpleCAD.state.view = { scale: 2, offsetX: 300, offsetY: 200 }; window.SimpleCAD.draw(); });
    await frames(page);
    return page.evaluate(() => document.getElementById('cv').toDataURL());
  };
  const a = await snap(fixNew());
  await assertFixNewLoaded(page);
  const b = await snap(fixNewExplicit());
  eq(a === b, true, 'canvas.toDataURL 完全一致');
});
AC('AC-08', NS + '様式なしプロジェクトの保存JSONは図形キー集合が従来どおり', async ({ page }) => {
  await load(page, fixOld());
  const d = await D(page);
  eq(Object.keys(d.shapes[0]).sort(), ['dash', 'dashOffset', 'fill', 'id', 'layer', 'lineCap', 'lineJoin', 'miterLimit', 'rot', 'stroke', 'strokeWidth', 'type', 'x1', 'x2', 'y1', 'y2'], '図形キー');
});

// ===== AC-09 .. AC-11: 読込時の同期 =====
AC('AC-09', NS + '読込時にByLayer図形はレイヤー値へ同期される', async ({ page }) => {
  const f = fixNew();
  Object.assign(f.shapes[0], { stroke: '#999999', strokeWidth: 9, dash: 'solid' });
  await load(page, f);
  const s1 = byId((await S(page)).shapes, 's1');
  expectSty(s1, 's1', '#ff0000', 1.5, 'dashed');
  eq(s1.byLayer, 7, 's1.byLayer');
});
AC('AC-10', NS + '色のみByLayerは色だけ同期し線幅・線種は図形値を保つ', async ({ page }) => {
  const f = fixNew();
  Object.assign(f.shapes[2], { stroke: '#999999', strokeWidth: 2, dash: 'dotted', byLayer: 1 });
  await load(page, f);
  const s3 = byId((await S(page)).shapes, 's3');
  expectSty(s3, 's3', '#ff0000', 2, 'dotted');
  eq(s3.byLayer, 1, 's3.byLayer');
});
AC('AC-11', NS + '線幅のみ・線種のみByLayerは該当項目だけ同期する', async ({ page }) => {
  await load(page, {
    layers: fixNewLayers(), activeLayer: 'L1', nextId: 3, nextLayerId: 3,
    shapes: [
      ln('w1', 'L1', 0, '#111111', 9, 'solid', { byLayer: 2 }),
      ln('w2', 'L1', 20, '#222222', 9, 'solid', { byLayer: 4 }),
    ],
  });
  const st = await S(page);
  expectSty(byId(st.shapes, 'w1'), 'byLayer 2 の図形', '#111111', 1.5, 'solid');
  expectSty(byId(st.shapes, 'w2'), 'byLayer 4 の図形', '#222222', 9, 'dashed');
});

// ===== AC-12 .. AC-15: レイヤー様式変更 =====
AC('AC-12', NS + 'レイヤー様式変更はByLayer図形だけを書き換える', async ({ page }) => {
  await load(page, fixNew());
  const r = await page.evaluate(s => window.SimpleCAD.layerAPI.setStyle('L1', s), AC12_STYLE);
  eq(r, true, 'setStyle の戻り値');
  expectAfterAc12(await S(page));
});
AC('AC-13', NS + 'setStyleは指定した項目だけ変更する', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { dash: 'solid' }));
  const st = await S(page);
  expectSty(st.layers[0], 'L1', '#ff0000', 1.5, 'solid');
  expectSty(byId(st.shapes, 's1'), 'A', '#ff0000', 1.5, 'solid');
});
AC('AC-14', NS + 'レイヤー様式変更後のSVGはByLayer図形のみ変わる', async ({ page }) => {
  await load(page, fixNew());
  const before = svgLines(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  await page.evaluate(s => window.SimpleCAD.layerAPI.setStyle('L1', s), AC12_STYLE);
  const after = svgLines(await page.evaluate(() => window.SimpleCAD.buildSVGString()));
  eq(before.length, 4, '操作前の line 要素数');
  eq(after.length, 4, 'line 要素数');
  ok(after[0].includes('stroke="#00ff00"') && after[0].includes('stroke-width="5"') && after[0].includes('stroke-dasharray="0.6,2"'), 'A 要素: ' + after[0]);
  ok(after[1].includes('stroke="#00aa00"') && after[1].includes('stroke-width="2"') && !after[1].includes('stroke-dasharray'), 'B 要素: ' + after[1]);
  // 書き出し原点は線幅込みの外接矩形で決まるため、座標属性は除いて比較し、B は平行移動のみであることを相対値で確認する
  const stripXY = el => el.replace(/\s(?:x1|y1|x2|y2)="[^"]*"/g, '');
  const xy = el => Object.fromEntries(['x1', 'y1', 'x2', 'y2'].map(k => [k, Number((el.match(new RegExp('\\s' + k + '="([^"]*)"')) || [])[1])]));
  const near = (v, want, label) => ok(Number.isFinite(v) && Math.abs(v - want) <= 0.015, `${label}: expected ${want}±0.015 but got ${v}`);
  eq(stripXY(after[1]), stripXY(before[1]), 'B 要素(座標属性を除く)が操作前と一致');
  const b0 = xy(before[1]), b1 = xy(after[1]), a1 = xy(after[0]);
  near(b0.x2 - b0.x1, 100, '操作前 B の x2-x1'); near(b0.y2 - b0.y1, 0, '操作前 B の y2-y1');
  near(b1.x2 - b1.x1, 100, '操作後 B の x2-x1'); near(b1.y2 - b1.y1, 0, '操作後 B の y2-y1');
  near(b1.y1 - a1.y1, 20, '操作後 B.y1 - A.y1');
});
AC('AC-15', NS + 'レイヤー様式変更でキャンバスのByLayer線の色だけが変わる', async ({ page }) => {
  const f = fixNew();
  f.layers[0].dash = 'solid';
  f.shapes[0].dash = 'solid';
  await load(page, f);
  await page.evaluate(() => {
    window.SimpleCAD.state.grid.show = false;
    window.SimpleCAD.state.view = { scale: 2, offsetX: 300, offsetY: 300 };
    window.SimpleCAD.draw();
  });
  await frames(page);
  const px = () => page.evaluate(() => {
    const cv = document.getElementById('cv');
    const k = cv.width / cv.getBoundingClientRect().width;
    const ctx = cv.getContext('2d');
    const at = (x, y) => Array.from(ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data);
    return { a: at(300 + 100, 300 + 0), b: at(300 + 100, 300 + 40) };
  });
  const before = await px();
  await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { stroke: '#00ff00' }));
  await frames(page);
  const after = await px();
  ok(before.a[0] > before.a[1] && before.a[0] > before.a[2], 'A 線上の変更前は R 優勢: ' + before.a);
  ok(after.a[1] > after.a[0] && after.a[1] > after.a[2], 'A 線上の変更後は G 優勢: ' + after.a);
  eq(after.b, before.b, 'B 線上の RGBA は変更前後で同一');
});

// ===== AC-16 .. AC-20: 移動・貼付・複製・付け替え =====
AC('AC-16', NS + 'レイヤー移動でByLayer図形は移動先レイヤーの様式になる', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => { window.SimpleCAD.select('s1'); window.SimpleCAD.state.activeLayer = 'L2'; window.SimpleCAD.layerAPI.moveSel(); });
  const s1 = byId((await S(page)).shapes, 's1');
  eq(s1.layer, 'L2', 's1.layer');
  expectSty(s1, 's1', '#0000ff', 0.5, 'solid');
  eq(s1.byLayer, 7, 's1.byLayer');
});
AC('AC-17', NS + '明示図形のレイヤー移動は様式を変えない', async ({ page }) => {
  await load(page, fixNew());
  await assertFixNewLoaded(page);
  await page.evaluate(() => { window.SimpleCAD.select('s2'); window.SimpleCAD.state.activeLayer = 'L2'; window.SimpleCAD.layerAPI.moveSel(); });
  const s2 = byId((await S(page)).shapes, 's2');
  eq(s2.layer, 'L2', 's2.layer');
  expectSty(s2, 's2', '#00aa00', 2, 'solid');
  ok(!hasKey(s2, 'byLayer'), 's2 に byLayer なし');
});
AC('AC-18', NS + '貼り付けた図形はByLayerを保持し所属レイヤーの様式と一致する', async ({ page }) => {
  await load(page, fixNew());
  const before = await ids(page);
  await page.evaluate(() => {
    window.SimpleCAD.select('s1');
    window.SimpleCAD.editAPI.copy();
    window.SimpleCAD.state.layers[0].locked = true;
    window.SimpleCAD.state.activeLayer = 'L2';
    window.SimpleCAD.editAPI.paste();
  });
  const added = await newShapes(page, before);
  eq(added.length, 1, '増えた図形数');
  eq(added[0].byLayer, 7, 'byLayer');
  eq(added[0].layer, 'L2', 'layer');
  expectSty(added[0], '貼付図形(L2 様式)', '#0000ff', 0.5, 'solid');
});
AC('AC-19', NS + '複製はByLayerを保持する', async ({ page }) => {
  await load(page, fixNew());
  const before = await ids(page);
  await page.evaluate(() => { window.SimpleCAD.select('s1'); window.SimpleCAD.editAPI.duplicate(); });
  const added = await newShapes(page, before);
  eq(added.length, 1, '増えた図形数');
  eq(added[0].byLayer, 7, 'byLayer');
  eq(added[0].layer, 'L1', 'layer');
  expectSty(added[0], '複製図形(L1 様式)', '#ff0000', 1.5, 'dashed');
});
AC('AC-20', NS + '存在しないレイヤーを指すByLayer図形は先頭レイヤーへ付け替えて同期する', async ({ page }) => {
  const f = fixNew();
  f.shapes[3].layer = 'LX';
  await load(page, f);
  const s4 = byId((await S(page)).shapes, 's4');
  eq(s4.layer, 'L1', 's4.layer');
  expectSty(s4, 's4', '#ff0000', 1.5, 'dashed');
  eq(s4.byLayer, 7, 's4.byLayer');
});

// ===== AC-21 .. AC-28: 不正値・サニタイズ =====
AC('AC-21', NS + '不正なレイヤー色は既定色になる', async ({ page }) => {
  for (const bad of ['javascript:alert(1)', 123, {}, 'url(#x)']) {
    const f = fixNew(); f.layers[0].stroke = bad;
    await load(page, f);
    const st = await S(page);
    eq(st.layers[0].stroke, '#000000', `L1.stroke (入力 ${canon(bad)})`);
    eq(byId(st.shapes, 's1').stroke, '#000000', `A.stroke (入力 ${canon(bad)})`);
  }
});
AC('AC-22', NS + '不正なレイヤー線幅は既定値か範囲内へ丸められる', async ({ page }) => {
  const cases = [[NaN, 2], ['abc', 2], [{}, 2], [-5, 0.1], [5000, 1000], [0.25, 0.25]];
  for (const [bad, want] of cases) {
    const f = fixNew(); f.layers[0].strokeWidth = bad;
    await load(page, f);
    const st = await S(page);
    eq(st.layers[0].strokeWidth, want, `L1.strokeWidth (入力 ${canon(bad)})`);
    eq(byId(st.shapes, 's1').strokeWidth, want, `A.strokeWidth (入力 ${canon(bad)})`);
  }
});
AC('AC-23', NS + '不正なレイヤー線種は実線になる', async ({ page }) => {
  for (const bad of ['zigzag', 7, null, ['dashed']]) {
    const f = fixNew(); f.layers[0].dash = bad;
    await load(page, f);
    const st = await S(page);
    eq(st.layers[0].dash, 'solid', `L1.dash (入力 ${canon(bad)})`);
    eq(byId(st.shapes, 's1').dash, 'solid', `A.dash (入力 ${canon(bad)})`);
  }
});
AC('AC-24', NS + 'レイヤー様式のgetterが例外を投げても既定値で復旧する', async ({ page }) => {
  await load(page, fixNew());
  const r = await page.evaluate(() => {
    const l = window.SimpleCAD.state.layers[0];
    for (const k of ['stroke', 'strokeWidth', 'dash']) {
      Object.defineProperty(l, k, { get() { throw new Error('boom'); }, configurable: true, enumerable: true });
    }
    try { window.SimpleCAD.layerAPI.ensure(); return { dump: window.SimpleCAD.dumpJSON() }; }
    catch (e) { return { error: String(e && e.message) }; }
  });
  ok(!r.error, '例外なし: ' + r.error);
  const l1 = r.dump.layers[0];
  expectSty(l1, 'L1', '#000000', 2, 'solid');
  eq([l1.id, l1.name], ['L1', 'WALL'], 'id・name は保持');
  expectSty(byId(r.dump.shapes, 's1'), 'A は L1 様式と一致', '#000000', 2, 'solid');
});
AC('AC-25', NS + 'レイヤーの未知キーは引き続き除去される', async ({ page }) => {
  const f = fixNew(); f.layers[0].evil = 1; f.layers[0].onload = 'x';
  await load(page, f);
  const d = await D(page);
  eq(Object.keys(d.layers[0]).sort(), KEYS7, 'L1 のキー');
});
AC('AC-26', NS + '不正なbyLayer値は除去され図形の明示値を保つ', async ({ page }) => {
  for (const bad of [0, 8, -1, 1.5, '7', true, null, {}, NaN, [7]]) {
    await load(page, {
      layers: fixNewLayers(), activeLayer: 'L1', nextId: 2, nextLayerId: 3,
      shapes: [ln('x1', 'L1', 0, '#123456', 4, 'dotted', { byLayer: bad })],
    });
    const x = byId((await S(page)).shapes, 'x1');
    ok(!hasKey(x, 'byLayer'), `byLayer キーなし (入力 ${canon(bad)})`);
    expectSty(x, `図形の明示値 (入力 ${canon(bad)})`, '#123456', 4, 'dotted');
  }
});
AC('AC-27', NS + '有効なbyLayer値1〜7は保持される', async ({ page }) => {
  for (let v = 1; v <= 7; v++) {
    await load(page, {
      layers: fixNewLayers(), activeLayer: 'L1', nextId: 2, nextLayerId: 3,
      shapes: [ln('x1', 'L1', 0, '#123456', 4, 'dotted', { byLayer: v })],
    });
    eq(byId((await S(page)).shapes, 'x1').byLayer, v, `state の byLayer (入力 ${v})`);
    eq(byId((await D(page)).shapes, 'x1').byLayer, v, `dumpJSON の byLayer (入力 ${v})`);
  }
});
AC('AC-28', NS + '不正値でsetStyleしても状態は正規化される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { stroke: 'javascript:x', strokeWidth: -1, dash: 'x' }));
  const st = await S(page);
  expectSty(st.layers[0], 'L1', '#ff0000', 0.1, 'dashed');
  expectSty(byId(st.shapes, 's1'), 'A', '#ff0000', 0.1, 'dashed');
});

// ===== AC-29 .. AC-32: 履歴 =====
const dumpNoTime = async page => { const d = await D(page); delete d.savedAt; return d; };
AC('AC-29', NS + '存在しないレイヤーや無変更のsetStyleはfalseで履歴を積まない', async ({ page }) => {
  await load(page, fixNew());
  const d0 = await dumpNoTime(page);
  const r1 = await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('NOPE', { stroke: '#00ff00' }));
  const r2 = await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { stroke: '#ff0000' }));
  eq([r1, r2], [false, false], '戻り値');
  eq(await dumpNoTime(page), d0, '状態不変');
  await page.evaluate(() => window.SimpleCAD.undo());
  eq(await dumpNoTime(page), d0, 'undo 後も状態不変(履歴は空)');
});
AC('AC-30', NS + 'レイヤー様式変更は1回のundoでレイヤーとByLayer図形が同時に戻る', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(s => window.SimpleCAD.layerAPI.setStyle('L1', s), AC12_STYLE);
  await page.evaluate(() => window.SimpleCAD.undo());
  const st = await S(page);
  expectFixNewValues(st);
  for (const l of st.layers) eq(Object.keys(l).sort(), KEYS7, 'undo 後のレイヤーキー');
});
AC('AC-31', NS + 'レイヤー様式変更はredoで再適用される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(s => window.SimpleCAD.layerAPI.setStyle('L1', s), AC12_STYLE);
  await page.evaluate(() => window.SimpleCAD.undo());
  await page.evaluate(() => window.SimpleCAD.redo());
  expectAfterAc12(await S(page));
});
AC('AC-32', NS + 'ByLayer適用は1回のundoで明示様式へ戻りredoで再適用される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.select('s2'));
  await setByLayerCheck(page, true);
  await domClick(page, '#btnApply');
  const applied = byId((await S(page)).shapes, 's2');
  eq(applied.byLayer, 7, '適用後 B.byLayer');
  expectSty(applied, '適用後 B', '#ff0000', 1.5, 'dashed');
  await page.evaluate(() => window.SimpleCAD.undo());
  const un = byId((await S(page)).shapes, 's2');
  expectSty(un, 'undo 後 B', '#00aa00', 2, 'solid');
  ok(!hasKey(un, 'byLayer'), 'undo 後 B に byLayer なし');
  await page.evaluate(() => window.SimpleCAD.redo());
  eq(byId((await S(page)).shapes, 's2'), applied, 'redo 後は適用後と同じ');
});

// ===== AC-33 .. AC-36: 保存・復元 =====
const AUTOSAVE = 'simplecad.autosave.v1';
AC('AC-33', NS + '自動保存にレイヤー様式とbyLayerが保存される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.saveNow());
  const j = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), AUTOSAVE);
  eq(j.version, 1, 'version');
  expectSty(j.layers[0], 'layers[0]', '#ff0000', 1.5, 'dashed');
  eq(byId(j.shapes, 's1').byLayer, 7, 's1.byLayer');
  eq(byId(j.shapes, 's3').byLayer, 1, 's3.byLayer');
  ok(!hasKey(byId(j.shapes, 's2'), 'byLayer'), 's2 に byLayer キーなし');
});
AC('AC-34', NS + '自動保存からの復元で様式とByLayerが往復する', async ({ page }) => {
  await load(page, fixNew());
  await assertFixNewLoaded(page);
  const before = await S(page);
  await page.evaluate(() => window.SimpleCAD.saveNow());
  await page.evaluate(() => window.SimpleCAD.reloadFromStore());
  eq(await S(page), before, '復元後の layers/shapes');
});
AC('AC-35', NS + 'JSON保存→読込の往復で様式とByLayerが一致する', async ({ page }) => {
  await load(page, fixNew());
  const j = await D(page);
  expectSty(j.layers[0], '保存 JSON の L1', '#ff0000', 1.5, 'dashed');
  eq(byId(j.shapes, 's1').byLayer, 7, '保存 JSON の s1.byLayer');
  await load(page, emptyProject());
  await page.evaluate(o => window.SimpleCAD.loadJSON(o), JSON.parse(JSON.stringify(j)));
  const j2 = await D(page);
  eq(j2.layers, j.layers, 'layers');
  eq(j2.shapes, j.shapes, 'shapes');
});
AC('AC-36', NS + '自動保存バックアップからの復元でも様式とByLayerが保たれる', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.saveNow());
  // 既存のバックアップ復元テストと同じ手順: 次の保存で直前の正常データがバックアップへ移る
  await load(page, { layers: [LY('L1', 'レイヤー1')], activeLayer: 'L1', nextId: 2, nextLayerId: 2,
    shapes: [ln('other', 'L1', 5, '#000000', 1, 'solid')] });
  await page.evaluate(() => window.SimpleCAD.saveNow());
  const r = await page.evaluate(() => {
    const backup = JSON.parse(localStorage.getItem('simplecad.autosave.backup.v1') || 'null');
    localStorage.setItem('simplecad.autosave.v1', '{"shapes":');
    const restored = window.SimpleCAD.reloadFromStore();
    return { backupHasFixNew: !!(backup && backup.shapes && backup.shapes.some(s => s.id === 's1')), restored };
  });
  ok(r.backupHasFixNew, 'バックアップに FIX-NEW が入っている(手順の前提)');
  const st = await S(page);
  expectSty(st.layers[0], '復元後の L1', '#ff0000', 1.5, 'dashed');
  eq(byId(st.shapes, 's1').byLayer, 7, '復元後の s1.byLayer');
});

// ===== AC-37 .. AC-41: UI =====
AC('AC-37', NS + 'レイヤー行に色・線幅・線種コントロールがありaria-labelを持つ', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.render());
  // renderLayers は後ろのレイヤーから並べる(HEAD から不変)ため、行は位置ではなく aria-label の名前で特定する
  const rows = await page.evaluate(() => ['WALL', 'FURN'].map(name => {
    const row = Array.from(document.querySelectorAll('.lrow')).find(r => r.querySelector(`[aria-label^="${name}の"]`));
    if (!row) return null;
    const c = row.querySelector('input.lcol[type=color]'), w = row.querySelector('input.lwid[type=number]'), d = row.querySelector('select.ldash');
    return {
      col: c && { aria: c.getAttribute('aria-label'), value: c.value },
      wid: w && { aria: w.getAttribute('aria-label'), value: w.value },
      dash: d && { aria: d.getAttribute('aria-label'), value: d.value, options: Array.from(d.options).map(o => o.value) },
    };
  }));
  ok(rows[0] && rows[1], 'WALL と FURN の行がある: ' + canon(rows));
  const want = [['WALL', '#ff0000', '1.5', 'dashed'], ['FURN', '#0000ff', '0.5', 'solid']];
  rows.forEach((r, i) => {
    const [name, col, wid, dash] = want[i];
    ok(r.col && r.wid && r.dash, `${i + 1} 行目に 3 コントロールがある: ` + canon(r));
    eq(r.col, { aria: name + 'の色', value: col }, `${i + 1} 行目の色`);
    eq(r.wid, { aria: name + 'の線幅', value: wid }, `${i + 1} 行目の線幅`);
    eq(r.dash, { aria: name + 'の線種', value: dash, options: ['solid', 'dashed', 'dotted', 'dashdot', 'dashdotdot'] }, `${i + 1} 行目の線種`);
  });
});
const rowSet = (page, sel, value, name = 'WALL') => page.evaluate(({ sel, value, name }) => {
  const row = Array.from(document.querySelectorAll('.lrow')).find(r => r.querySelector(`[aria-label^="${name}の"]`));
  const el = row && row.querySelector(sel); if (!el) throw new Error('要素なし: ' + name + ' の行の ' + sel);
  el.value = value; el.dispatchEvent(new Event('change', { bubbles: true }));
}, { sel, value, name });
AC('AC-38', NS + 'レイヤー行の線種変更は1履歴でByLayer図形へ反映される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.render());
  await rowSet(page, '.ldash', 'dotted');
  let st = await S(page);
  eq([st.layers[0].dash, byId(st.shapes, 's1').dash, byId(st.shapes, 's2').dash], ['dotted', 'dotted', 'solid'], '発火後の L1/A/B の dash');
  await page.evaluate(() => window.SimpleCAD.undo());
  st = await S(page);
  eq([st.layers[0].dash, byId(st.shapes, 's1').dash], ['dashed', 'dashed'], 'undo 1 回後の L1/A の dash');
});
AC('AC-39', NS + 'レイヤー行の色変更は1履歴でByLayer図形へ反映される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.render());
  await rowSet(page, '.lcol', '#00ff00');
  let st = await S(page);
  eq([st.layers[0].stroke, byId(st.shapes, 's1').stroke, byId(st.shapes, 's3').stroke, byId(st.shapes, 's2').stroke],
    ['#00ff00', '#00ff00', '#00ff00', '#00aa00'], '発火後の L1/A/C/B の stroke');
  await page.evaluate(() => window.SimpleCAD.undo());
  st = await S(page);
  eq([st.layers[0].stroke, byId(st.shapes, 's1').stroke, byId(st.shapes, 's3').stroke], ['#ff0000', '#ff0000', '#ff0000'], 'undo 1 回後の L1/A/C の stroke');
});
AC('AC-40', NS + 'レイヤー行の線幅は範囲へ丸められ空欄は無視される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.render());
  await rowSet(page, '.lwid', '5000');
  eq((await S(page)).layers[0].strokeWidth, 1000, '1 回目の L1.strokeWidth');
  await rowSet(page, '.lwid', '');
  eq((await S(page)).layers[0].strokeWidth, 1000, '2 回目の L1.strokeWidth');
  eq(await page.evaluate(() => Array.from(document.querySelectorAll('.lrow')).find(r => r.querySelector('[aria-label^="WALLの"]')).querySelector('.lwid').value), '1000', '再描画後の .lwid の value');
  await page.evaluate(() => window.SimpleCAD.undo());
  eq((await S(page)).layers[0].strokeWidth, 1.5, 'undo 1 回で 1.5 に戻る(履歴は増えていない)');
});
AC('AC-41', NS + 'プロパティにレイヤー準拠チェックがある', async ({ page }) => {
  const r = await page.evaluate(() => {
    const el = document.getElementById('pByLayer');
    if (!el) return null;
    const lab = el.closest('label') || document.querySelector('label[for="pByLayer"]');
    return { tag: el.tagName, type: el.type, checked: el.checked, label: lab ? lab.textContent : '' };
  });
  ok(r, '#pByLayer がない');
  eq([r.tag, r.type, r.checked], ['INPUT', 'checkbox', false], 'タグ/type/checked');
  ok(r.label.includes('レイヤー準拠'), 'ラベル文字列に「レイヤー準拠」を含む: ' + r.label);
});

// ===== AC-42 .. AC-46: 適用・作図 =====
AC('AC-42', NS + 'レイヤー準拠ONで選択へ適用するとbyLayer=7でレイヤー様式になる', async ({ page }) => {
  await load(page, fixNew());
  await setPanel(page, { stroke: '#123456', width: 4, dash: 'solid' });
  await page.evaluate(() => window.SimpleCAD.select('s2'));
  const style = await page.evaluate(() => window.SimpleCAD.state.style);
  eq([style.stroke.toLowerCase(), style.strokeWidth, style.dash], ['#123456', 4, 'solid'], '選択後もパネル値は #123456 / 4 / solid(入力の前提)');
  await setByLayerCheck(page, true);
  await domClick(page, '#btnApply');
  const b = byId((await S(page)).shapes, 's2');
  eq(b.byLayer, 7, 'B.byLayer');
  expectSty(b, 'B(パネル値にならない)', '#ff0000', 1.5, 'dashed');
});
AC('AC-43', NS + 'レイヤー準拠OFFで選択へ適用するとbyLayerが外れパネル値になる', async ({ page }) => {
  await load(page, fixNew());
  await setPanel(page, { stroke: '#123456', width: 4, dash: 'solid' });
  await page.evaluate(() => window.SimpleCAD.select('s1'));
  const style = await page.evaluate(() => window.SimpleCAD.state.style);
  eq([style.stroke.toLowerCase(), style.strokeWidth, style.dash], ['#123456', 4, 'solid'], '選択後もパネル値は #123456 / 4 / solid(入力の前提)');
  await setByLayerCheck(page, false);
  await domClick(page, '#btnApply');
  const st = await S(page);
  const a = byId(st.shapes, 's1');
  ok(!hasKey(a, 'byLayer'), 'A に byLayer キーなし');
  expectSty(a, 'A', '#123456', 4, 'solid');
  expectSty(st.layers[0], 'L1 様式は不変', '#ff0000', 1.5, 'dashed');
});
AC('AC-44', NS + '色スウォッチ適用は色ビットだけを解除する', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.select('s1'));
  const col = await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('#swatches button')).find(x => (x.getAttribute('title') || '').toLowerCase() !== '#ff0000');
    if (!b) throw new Error('現在色と異なるスウォッチがない');
    b.click();
    return b.getAttribute('title').toLowerCase();
  });
  const a = byId((await S(page)).shapes, 's1');
  eq(a.byLayer, 6, 'A.byLayer');
  expectSty(a, 'A', col, 1.5, 'dashed');
});
const drawLineOnL1 = async (page) => {
  await page.evaluate(() => { window.SimpleCAD.state.activeLayer = 'L1'; window.SimpleCAD.state.grid.snap = false; window.SimpleCAD.setTool('line'); });
  await drag(page, 300, 300, 420, 340);
};
AC('AC-45', NS + 'レイヤー準拠ONで作図した図形はbyLayer=7になる', async ({ page }) => {
  await load(page, fixNew());
  await setByLayerCheck(page, true);
  const before = await ids(page);
  await drawLineOnL1(page);
  const added = await newShapes(page, before);
  eq(added.length, 1, '増えた図形数');
  eq(added[0].byLayer, 7, 'byLayer');
  eq(added[0].layer, 'L1', 'layer');
  expectSty(added[0], '新規図形(L1 様式)', '#ff0000', 1.5, 'dashed');
});
AC('AC-46', NS + 'レイヤー準拠OFFで作図した図形はbyLayerを持たない', async ({ page }) => {
  await load(page, fixNew());
  await setByLayerCheck(page, false);
  const style = await page.evaluate(() => window.SimpleCAD.state.style);
  const before = await ids(page);
  await drawLineOnL1(page);
  const added = await newShapes(page, before);
  eq(added.length, 1, '増えた図形数');
  ok(!hasKey(added[0], 'byLayer'), 'byLayer キーなし');
  eq([added[0].stroke, added[0].strokeWidth, added[0].dash], [style.stroke, style.strokeWidth, style.dash], 'state.style の値');
});
AC('AC-47', NS + 'ロック中レイヤーも様式を変更できる', async ({ page }) => {
  const f = fixNew(); f.layers[0].locked = true;
  await load(page, f);
  const r = await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { stroke: '#00ff00' }));
  eq(r, true, '戻り値');
  const st = await S(page);
  eq([st.layers[0].stroke, byId(st.shapes, 's1').stroke, st.layers[0].locked], ['#00ff00', '#00ff00', true], 'L1.stroke / A.stroke / L1.locked');
});
AC('AC-48', NS + '新規レイヤーは既定様式で作られる', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.layerAPI.add());
  const st = await S(page);
  const last = st.layers[st.layers.length - 1];
  eq(st.layers.length, 3, 'レイヤー数');
  expectSty(last, '末尾レイヤー', '#000000', 2, 'solid');
  eq(Object.keys(last).length, 7, 'キー数');
});

// ===== AC-49 .. AC-55: DXF 出力 =====
const buildDxf = page => page.evaluate(() => window.SimpleCAD.buildDXF());
AC('AC-49', NS + 'DXFのLAYER表に色・線種・線幅が出力される', async ({ page }) => {
  await load(page, fixNew());
  const dxf = await buildDxf(page);
  const w = layerRec(dxf, 'WALL'), f = layerRec(dxf, 'FURN');
  eq([recGet(w, 70), recGet(w, 62), recGet(w, 6), recGet(w, 370), recGet(w, 420)], ['0', '1', 'DASHED', '150', undefined], 'WALL の 70/62/6/370/420');
  eq([recGet(f, 62), recGet(f, 6), recGet(f, 370)], ['5', 'CONTINUOUS', '50'], 'FURN の 62/6/370');
});
AC('AC-50', NS + 'DXFの非表示レイヤーは色番号が負になる', async ({ page }) => {
  const f = fixNew(); f.layers[0].visible = false;
  await load(page, f);
  eq(recGet(layerRec(await buildDxf(page), 'WALL'), 62), '-1', 'WALL の 62');
});
AC('AC-51', NS + 'DXFのACI外のレイヤー色は62=7と420で出力される', async ({ page }) => {
  const f = fixNew();
  f.layers[0].stroke = '#123456';
  f.shapes[0].stroke = '#123456'; f.shapes[2].stroke = '#123456';
  await load(page, f);
  const w = layerRec(await buildDxf(page), 'WALL');
  eq([recGet(w, 62), recGet(w, 420)], ['7', '1193046'], 'WALL の 62/420');
});
AC('AC-52', NS + 'DXFのByLayer図形は62=256・6=BYLAYER・370=-1で出力される', async ({ page }) => {
  await load(page, fixNew());
  const a = lineAt(await buildDxf(page), 'WALL', 0);
  eq([recGet(a, 62), recGet(a, 6), recGet(a, 370), recGet(a, 420)], ['256', 'BYLAYER', '-1', undefined], 'A の 62/6/370/420');
});
AC('AC-53', NS + 'DXFの明示図形は従来どおり明示コードで出力される', async ({ page }) => {
  await load(page, fixNew());
  await assertFixNewLoaded(page);
  const b = lineAt(await buildDxf(page), 'WALL', 20);
  eq([recGet(b, 6), recGet(b, 370)], ['CONTINUOUS', '200'], 'B の 6/370');
  ok(!recHas(b, 62, 256), 'B は 62=256 を含まない');
  ok(recGet(b, 62) !== undefined || recGet(b, 420) !== undefined, 'B は 62 か 420 のどちらかを持つ');
  await load(page, fixNewExplicit());
  const be = lineAt(await buildDxf(page), 'WALL', 20);
  eq(pairsOf(b), pairsOf(be), 'FIX-NEW-EXPLICIT の同じ LINE レコードと全対が一致');
});
AC('AC-54', NS + 'DXFの色のみByLayer図形は色だけ256で線種・線幅は明示', async ({ page }) => {
  await load(page, fixNew());
  const c = lineAt(await buildDxf(page), 'WALL', 40);
  eq([recGet(c, 62), recGet(c, 420), recGet(c, 6), recGet(c, 370)], ['256', undefined, 'CONTINUOUS', '200'], 'C の 62/420/6/370');
});
AC('AC-55', NS + '旧JSONのDXF出力はエンティティにBYLAYERコードを含まない', async ({ page }) => {
  await load(page, fixOld());
  const dxf = await buildDxf(page);
  const ents = entSection(dxf);
  ok(ents.length > 0, 'ENTITIES にレコードがある');
  for (const r of ents) {
    ok(!recHas(r, 62, 256) && !recHas(r, 6, 'BYLAYER') && !recHas(r, 370, -1), 'BYLAYER コードを含むレコード: ' + pairsOf(r).join(','));
  }
  eq(recGet(lineAt(dxf, 'WALL', 0), 6), 'DASHED', 's1 の LINE の 6');
});

// ===== AC-56 .. AC-65, AC-70..72: DXF 読込 =====
const importDxf = (page, text) => page.evaluate(t => window.SimpleCAD.importVector(t, 'dxf'), text);
// DXF-1 の e1..e4 (DXF y = 0,10,20,30) を |y1| で特定
const eShapes = (added) => {
  const out = {};
  [['e1', 0], ['e2', 10], ['e3', 20], ['e4', 30]].forEach(([k, y]) => { out[k] = added.find(s => s.type === 'line' && Math.abs(Math.abs(s.y1) - y) < 1e-6); });
  return out;
};
async function importDxf1Into(page, projectOver, text) {
  await load(page, projectOver);
  const before = await ids(page);
  await importDxf(page, text || dxf1());
  return newShapes(page, before);
}
AC('AC-56', NS + 'DXF読込でレイヤー表の色・線幅・線種がレイヤー様式になる', async ({ page }) => {
  await importDxf1Into(page, emptyProject());
  const w = layerByName(await S(page), 'WALL');
  ok(w, 'WALL レイヤーがある');
  expectSty(w, 'WALL', '#ff0000', 1.5, 'solid');
  eq(Object.keys(w).length, 7, 'キー数');
});
AC('AC-57', NS + 'DXF読込で様式コード省略のエンティティはbyLayer=7になる', async ({ page }) => {
  const e = eShapes(await importDxf1Into(page, emptyProject()));
  ok(e.e1, 'e1 が生成される');
  eq(e.e1.byLayer, 7, 'e1.byLayer');
  expectSty(e.e1, 'e1', '#ff0000', 1.5, 'solid');
});
AC('AC-58', NS + 'DXF読込で明示的なBYLAYERコードのエンティティはbyLayer=7になる', async ({ page }) => {
  const e = eShapes(await importDxf1Into(page, emptyProject()));
  ok(e.e2, 'e2 が生成される');
  eq(e.e2.byLayer, 7, 'e2.byLayer');
  expectSty(e.e2, 'e2', '#ff0000', 1.5, 'solid');
});
AC('AC-59', NS + 'DXF読込で色だけ明示のエンティティはbyLayer=6になる', async ({ page }) => {
  const e = eShapes(await importDxf1Into(page, emptyProject()));
  ok(e.e3, 'e3 が生成される');
  eq(e.e3.byLayer, 6, 'e3.byLayer');
  expectSty(e.e3, 'e3', '#0000ff', 1.5, 'solid');
});
AC('AC-60', NS + 'DXF読込で線種・線幅が明示のエンティティはbyLayer=1になる', async ({ page }) => {
  const e = eShapes(await importDxf1Into(page, emptyProject()));
  ok(e.e4, 'e4 が生成される');
  eq(e.e4.byLayer, 1, 'e4.byLayer');
  expectSty(e.e4, 'e4', '#ff0000', 0.5, 'solid');
});
AC('AC-61', NS + 'DXF読込で同名の既存レイヤーと異なる項目は明示値になり既存レイヤーは変わらない', async ({ page }) => {
  const over = { layers: [LY('L1', 'WALL', { stroke: '#00ff00', strokeWidth: 1.5, dash: 'solid' })], activeLayer: 'L1', nextId: 1, nextLayerId: 2, shapes: [] };
  const added = await importDxf1Into(page, over);
  const st = await S(page);
  eq(st.layers.filter(l => l.name === 'WALL').length, 1, '同名レイヤーは増えない');
  expectSty(layerByName(st, 'WALL'), 'WALL の様式', '#00ff00', 1.5, 'solid');
  const e = eShapes(added);
  ok(e.e1 && e.e3 && e.e4, 'e1/e3/e4 が生成される');
  eq([e.e1.stroke.toLowerCase(), e.e1.byLayer], ['#ff0000', 6], 'e1 の stroke/byLayer');
  eq([e.e3.stroke.toLowerCase(), e.e3.byLayer], ['#0000ff', 6], 'e3 の stroke/byLayer');
  eq([e.e4.stroke.toLowerCase(), e.e4.strokeWidth], ['#ff0000', 0.5], 'e4 の stroke/strokeWidth');
  ok(!hasKey(e.e4, 'byLayer'), 'e4 に byLayer キーなし');
});
AC('AC-62', NS + 'DXF読込でINSERT展開された図形はbyLayerを持たない', async ({ page }) => {
  const text = dxf1({ blocks: blockSection(), entities: [[0, 'INSERT'], [8, 'WALL'], [2, 'B1'], [10, 0], [20, 0], [30, 0]] });
  const added = await importDxf1Into(page, emptyProject(), text);
  const lines = added.filter(s => s.type === 'line');
  ok(lines.length >= 1, 'INSERT 展開で線が生成される');
  for (const l of lines) {
    ok(!hasKey(l, 'byLayer'), 'byLayer キーなし');
    eq(String(l.stroke).toLowerCase(), '#ff0000', 'stroke');
  }
});
AC('AC-63', NS + 'DXF読込でBYBLOCK指定はbyLayerビットを立てない', async ({ page }) => {
  const text = dxf1({ entities: lineEnt('WALL', 0, [[62, 0], [6, 'BYBLOCK'], [370, -2]]) });
  const added = await importDxf1Into(page, emptyProject(), text);
  const lines = added.filter(s => s.type === 'line');
  eq(lines.length, 1, '生成された線の数');
  ok(!hasKey(lines[0], 'byLayer'), 'byLayer キーなし');
});
AC('AC-64', NS + 'DXF書出→読込の往復でレイヤー様式とbyLayerが保たれる', async ({ page }) => {
  await load(page, fixNew());
  const t = await buildDxf(page);
  await load(page, emptyProject());
  const before = await ids(page);
  await importDxf(page, t);
  const st = await S(page);
  const added = await newShapes(page, before);
  expectSty(layerByName(st, 'WALL'), 'WALL', '#ff0000', 1.5, 'dashed');
  expectSty(layerByName(st, 'FURN'), 'FURN', '#0000ff', 0.5, 'solid');
  const at = y => { const s = added.find(x => x.type === 'line' && Math.abs(Math.abs(x.y1) - y) < 1e-6); if (!s) throw new Error('|y|=' + y + ' の線がない'); return s; };
  const A = at(0), B = at(20), C = at(40), D = at(60);
  eq(A.byLayer, 7, 'A.byLayer');
  ok(!hasKey(B, 'byLayer'), 'B に byLayer なし');
  expectSty(B, 'B', '#00aa00', 2, 'solid');
  eq(C.byLayer, 1, 'C.byLayer');
  eq([C.strokeWidth, C.dash], [2, 'solid'], 'C の幅/線種');
  eq(D.byLayer, 7, 'D.byLayer');
  eq(st.layers.find(l => l.id === D.layer)?.name, 'FURN', 'D のレイヤー名');
});
AC('AC-65', NS + 'SVG読込の図形はbyLayerを持たない', async ({ page }) => {
  await load(page, fixNew());
  const before = await ids(page);
  await page.evaluate(() => window.SimpleCAD.importVector('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="10" y2="0" stroke="#ff0000"/></svg>', 'svg'));
  const added = await newShapes(page, before);
  ok(added.length >= 1, 'SVG 読込で図形が生成される');
  for (const s of added) ok(!hasKey(s, 'byLayer'), 'byLayer キーなし');
});

// ===== AC-66, AC-68: ゲート =====
const runNode = (args, extraEnv = {}) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...extraEnv }, timeout: 580000 });
AC('AC-66', 'サイズ/index.htmlは768KiB以下', async () => {
  const r = runNode(['test/sizecheck.mjs']);
  eq(r.status, 0, 'node test/sizecheck.mjs の終了コード: ' + (r.stdout || '').slice(-300));
}, false);
AC('AC-68', 'a11y/レイヤー行の新コントロールを含めてa11y検査が通る', async () => {
  const r = runNode(['test/a11ycheck.mjs']);
  eq(r.status, 0, 'node test/a11ycheck.mjs の終了コード: ' + ((r.stdout || '') + (r.stderr || '')).slice(-300));
}, false);

// ===== AC-69 =====
AC('AC-69', NS + '5000個のByLayer図形でも様式変更が2秒以内に完了する', async ({ page }) => {
  const shapes = [];
  for (let i = 0; i < 5000; i++) shapes.push(ln('p' + i, 'L1', i, '#ff0000', 1.5, 'dashed', { byLayer: 7 }));
  await load(page, { layers: fixNewLayers(), activeLayer: 'L1', nextId: 5001, nextLayerId: 3, shapes });
  const r = await page.evaluate(() => {
    const t = performance.now();
    window.SimpleCAD.layerAPI.setStyle('L1', { stroke: '#00ff00' });
    const ms = performance.now() - t;
    return { ms, all: window.SimpleCAD.state.shapes.length, ok: window.SimpleCAD.state.shapes.every(s => String(s.stroke).toLowerCase() === '#00ff00') };
  });
  eq(r.all, 5000, '図形数');
  ok(r.ms < 2000, `所要時間 ${Math.round(r.ms)} ms (2000 ms 未満)`);
  ok(r.ok, '全 5000 図形の stroke が #00ff00');
});

// ===== AC-70 .. AC-72 =====
AC('AC-70', NS + 'DXF読込でロック中の同名レイヤーを避けた図形は実際の配置先レイヤーと比較される', async ({ page }) => {
  const over = {
    layers: [
      LY('L1', 'WALL', { locked: true, stroke: '#ff0000', strokeWidth: 1.5, dash: 'solid' }),
      LY('L2', 'FURN', { locked: false, stroke: '#0000ff', strokeWidth: 0.5, dash: 'dotted' }),
    ],
    activeLayer: 'L2', nextId: 1, nextLayerId: 3, shapes: [],
  };
  const added = await importDxf1Into(page, over);
  eq(added.length, 4, '増えた図形数');
  ok(added.every(s => s.layer === 'L2'), '全図形の layer が L2');
  ok(added.every(s => !hasKey(s, 'byLayer')), '全図形に byLayer キーなし');
  const e = eShapes(added);
  ok(e.e1 && e.e2 && e.e3 && e.e4, 'e1..e4 が生成される');
  expectSty(e.e1, 'e1', '#ff0000', 1.5, 'solid');
  expectSty(e.e2, 'e2', '#ff0000', 1.5, 'solid');
  expectSty(e.e3, 'e3', '#0000ff', 1.5, 'solid');
  expectSty(e.e4, 'e4', '#ff0000', 0.5, 'solid');
  const st = await S(page);
  eq(st.layers.length, 2, 'レイヤー数');
  expectSty(layerByName(st, 'WALL'), 'WALL', '#ff0000', 1.5, 'solid');
  expectSty(layerByName(st, 'FURN'), 'FURN', '#0000ff', 0.5, 'dotted');
  eq([layerByName(st, 'WALL').locked, layerByName(st, 'FURN').locked], [true, false], 'locked は不変');
});
AC('AC-71', NS + 'DXF読込でTrueColor・非表示・ロックのレイヤーも様式を持ち図形が準拠する', async ({ page }) => {
  const text = dxf1({ layerExtra: [[70, 4], [62, -1], [420, 1193046], [6, 'CONTINUOUS'], [370, 150]] });
  const added = await importDxf1Into(page, emptyProject(), text);
  const st = await S(page);
  const w = layerByName(st, 'WALL');
  ok(w, 'WALL レイヤーがある');
  eq([w.visible, w.locked], [false, true], 'visible / locked');
  expectSty(w, 'WALL', '#123456', 1.5, 'solid');
  eq(Object.keys(w).length, 7, 'キー数');
  const e1 = eShapes(added).e1;
  ok(e1, 'e1 が生成される');
  eq(e1.layer, w.id, 'e1.layer');
  expectSty(e1, 'e1', '#123456', 1.5, 'solid');
  eq(e1.byLayer, 7, 'e1.byLayer');
});
const attribDxf = () => dxf1({
  blocks: blockSection(),
  entities: [
    [0, 'INSERT'], [8, 'WALL'], [66, 1], [2, 'B1'], [10, 0], [20, 0], [30, 0],
    [0, 'ATTRIB'], [8, 'WALL'], [10, 0], [20, 0], [40, 5], [1, 'ABC'], [2, 'TAG'],
    [0, 'SEQEND'], [8, 'WALL'],
  ],
});
AC('AC-72', NS + 'DXF読込でINSERTに付属するATTRIBはbyLayerを持たない', async ({ page }) => {
  const added = await importDxf1Into(page, emptyProject(), attribDxf());
  const t = added.find(s => s.type === 'text' && s.text === 'ABC');
  ok(t, 'text が ABC の文字図形が生成される: ' + canon(added.map(s => [s.type, s.text])));
  ok(!hasKey(t, 'byLayer'), 'ATTRIB 由来の text に byLayer キーなし');
  eq(String(t.stroke).toLowerCase(), '#ff0000', 'text の stroke');
  const lines = added.filter(s => s.type === 'line');
  ok(lines.length >= 1 && lines.every(l => !hasKey(l, 'byLayer')), 'ブロック由来の線に byLayer キーなし');
});

// ===== AC-73 .. AC-79 =====
AC('AC-73', NS + '凍結されたByLayer図形があってもレイヤー様式変更は同期される', async ({ page }) => {
  await load(page, fixNew());
  const r = await page.evaluate(s => {
    try {
      Object.freeze(window.SimpleCAD.state.shapes[0]);
      const ret = window.SimpleCAD.layerAPI.setStyle('L1', s);
      return { ret, dump: window.SimpleCAD.dumpJSON(), shapes: JSON.parse(JSON.stringify(window.SimpleCAD.state.shapes)), layers: JSON.parse(JSON.stringify(window.SimpleCAD.state.layers)) };
    } catch (e) { return { error: String(e && e.message) }; }
  }, AC12_STYLE);
  ok(!r.error, '例外なし: ' + r.error);
  eq(r.ret, true, '戻り値');
  eq(r.shapes.length, 4, 'state の図形数');
  eq(r.dump.shapes.length, 4, 'dump の図形数');
  for (const [lab, list] of [['state', r.shapes], ['dumpJSON', r.dump.shapes]]) {
    const s1 = byId(list, 's1');
    eq(s1.byLayer, 7, lab + ' の s1.byLayer');
    expectSty(s1, lab + ' の s1', '#00ff00', 5, 'dotted');
  }
  expectSty(r.layers[0], 'L1 様式', '#00ff00', 5, 'dotted');
});
AC('AC-74', NS + 'レイヤー準拠ONはポリライン・文字・円弧ツールの新規図形にも付く', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => { window.SimpleCAD.state.view = { scale: 2, offsetX: 0, offsetY: 0 }; window.SimpleCAD.state.grid.snap = false; window.SimpleCAD.state.activeLayer = 'L1'; });
  await setByLayerCheck(page, true);
  const before = await ids(page);
  // (1) ポリライン
  await page.evaluate(() => window.SimpleCAD.setTool('polyline'));
  await clickAt(page, 400, 400); await clickAt(page, 500, 450); await clickAt(page, 600, 400);
  await page.evaluate(() => window.SimpleCAD.commitPoly(false));
  // (2) 文字
  await page.evaluate(() => window.SimpleCAD.setTool('text'));
  await clickAt(page, 400, 300);
  await page.evaluate(() => {
    const inp = document.getElementById('textInput');
    inp.value = 'ABC';
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  });
  // (3) 円弧: 中心→始点→終点
  await page.evaluate(() => window.SimpleCAD.setTool('arc'));
  await clickAt(page, 700, 300); await clickAt(page, 760, 300); await clickAt(page, 700, 360);
  const added = await newShapes(page, before);
  const fontSize = await page.evaluate(() => window.SimpleCAD.state.style.fontSize);
  eq(added.map(s => s.type).sort(), ['arc', 'polyline', 'text'], '増えた図形の type');
  for (const s of added) {
    eq(s.byLayer, 7, s.type + ' の byLayer');
    eq(s.layer, 'L1', s.type + ' の layer');
    expectSty(s, s.type, '#ff0000', 1.5, 'dashed');
  }
  eq(added.find(s => s.type === 'text').fontSize, fontSize, 'text の fontSize は state.style.fontSize');
});
AC('AC-75', NS + 'レイヤー準拠ONの選択へ適用は寸法を変えず文字にはbyLayer=7と字高を適用する', async ({ page }) => {
  const f = fixNew();
  f.shapes.push(
    { id: 's5', type: 'text', layer: 'L1', x: 0, y: 80, text: 'T', fontSize: 16, stroke: '#00aa00', strokeWidth: 2, dash: 'solid', fill: null },
    { id: 's6', type: 'dim', layer: 'L1', x1: 0, y1: 100, x2: 100, y2: 100, stroke: '#00aa00', strokeWidth: 2, dash: 'solid', fill: null },
  );
  f.nextId = 7;
  await load(page, f);
  const s6before = byId((await S(page)).shapes, 's6');
  ok(s6before, 's6(dim) が読み込まれる');
  await setPanel(page, { font: 24 });
  await page.evaluate(() => window.SimpleCAD.selectMany(['s5', 's6']));
  await setByLayerCheck(page, true);
  await domClick(page, '#btnApply');
  const st = await S(page);
  const s5 = byId(st.shapes, 's5');
  eq(s5.byLayer, 7, 's5.byLayer');
  expectSty(s5, 's5', '#ff0000', 1.5, 'dashed');
  eq(s5.fontSize, 24, 's5.fontSize');
  eq(byId(st.shapes, 's6'), s6before, 's6 は適用前のレコードと全キー・全値が一致');
});
AC('AC-76', NS + 'DXFの寸法はbyLayerを持っていても明示コードで出力される', async ({ page }) => {
  const dim = { id: 'd1', type: 'dim', layer: 'L1', x1: 0, y1: 0, x2: 100, y2: 0, stroke: '#ff0000', strokeWidth: 1.5, dash: 'dashed', fill: null };
  const over = bl => ({ layers: fixNewLayers(), activeLayer: 'L1', nextId: 2, nextLayerId: 3, shapes: [bl ? { ...dim, byLayer: 7 } : { ...dim }] });
  await load(page, over(true));
  eq(byId((await S(page)).shapes, 'd1').byLayer, 7, '読込後の dim.byLayer(入力の前提)');
  const d1 = await buildDxf(page);
  await load(page, over(false));
  const d2 = await buildDxf(page);
  const e1 = entSection(d1), e2 = entSection(d2);
  for (const r of e1) {
    ok(!recHas(r, 62, 256) && !recHas(r, 6, 'BYLAYER') && !recHas(r, 370, -1), 'BYLAYER コードを含むレコード: ' + pairsOf(r).join(','));
  }
  const lines = e1.filter(r => r.type === 'LINE');
  ok(lines.length >= 1, 'd1 に LINE レコードがある');
  for (const r of lines) eq([recGet(r, 62), recGet(r, 6), recGet(r, 370)], ['1', 'CONTINUOUS', '150'], 'd1 の LINE の 62/6/370');
  eq(e1.map(pairsOf), e2.map(pairsOf), 'd1 と d2 の ENTITIES が全対一致');
});
async function ac77Steps(page) {
  await load(page, fixNew());
  const j0 = await D(page);
  await page.evaluate(() => window.SimpleCAD.layerAPI.setStyle('L1', { stroke: '#00ff00' }));
  await setByLayerCheck(page, true);
  await page.evaluate(() => window.SimpleCAD.undo());
  const j1 = await D(page);
  await page.evaluate(() => window.SimpleCAD.saveNow());
  const auto = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), AUTOSAVE);
  return { j0, j1, auto };
}
AC('AC-77', NS + 'レイヤー準拠チェックの切替は履歴にも保存データにも入らない', async ({ page }) => {
  const { j0, j1, auto } = await ac77Steps(page);
  eq(j1.layers[0].stroke, '#ff0000', 'undo 1 回後の L1.stroke(切替は履歴を積まない)');
  eq(await page.evaluate(() => document.getElementById('pByLayer').checked), true, 'undo 後も #pByLayer.checked');
  eq(j1.layers, j0.layers, 'j1.layers === j0.layers');
  eq(j1.shapes, j0.shapes, 'j1.shapes === j0.shapes');
  for (const [lab, o] of [['j1', j1], ['自動保存 JSON', auto]]) {
    eq(Object.keys(o).sort(), Object.keys(j0).sort(), lab + ' のトップレベルキー集合');
    eq(Object.keys(o.style).sort(), Object.keys(j0.style).sort(), lab + ' の style キー集合');
  }
});
AC('AC-78', NS + 'レイヤー準拠チェックは開き直すとOFFに戻る', async ({ page }) => {
  await ac77Steps(page);
  eq(await page.evaluate(() => document.getElementById('pByLayer')?.checked), true, '開き直す前は ON(前提)');
  await page.goto(url);
  await page.waitForFunction(() => window.SimpleCAD && typeof window.SimpleCAD.shapeCount === 'function', null, { timeout: 5000 });
  eq(await page.evaluate(() => { const el = document.getElementById('pByLayer'); return el ? el.checked : null; }), false, '開き直し後の #pByLayer.checked');
});
AC('AC-79', NS + 'レイヤー様式変更はsaveNowを呼ばなくても自動保存に反映される', async ({ page }) => {
  await load(page, fixNew());
  await page.evaluate(() => window.SimpleCAD.saveNow());
  await page.evaluate(s => window.SimpleCAD.layerAPI.setStyle('L1', s), AC12_STYLE);
  const deadline = Date.now() + 6000;
  let j = null, done = false;
  while (Date.now() < deadline) {
    j = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), AUTOSAVE);
    if (j && j.layers && j.layers[0] && j.layers[0].stroke === '#00ff00') { done = true; break; }
    await page.waitForTimeout(100);
  }
  ok(done, '6 秒以内に自動保存へ反映されない');
  expectSty(j.layers[0], 'layers[0]', '#00ff00', 5, 'dotted');
  const s1 = byId(j.shapes, 's1');
  expectSty(s1, 's1', '#00ff00', 5, 'dotted');
  eq(s1.byLayer, 7, 's1.byLayer');
  eq(byId(j.shapes, 's3').stroke.toLowerCase(), '#00ff00', 's3.stroke');
  eq(byId(j.shapes, 's2').stroke.toLowerCase(), '#00aa00', 's2.stroke');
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
      ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
      const page = await ctx.newPage();
      page.on('dialog', d => d.accept());
      await page.goto(url);
      await page.waitForFunction(() => window.SimpleCAD && typeof window.SimpleCAD.shapeCount === 'function', null, { timeout: 10000 });
      await page.evaluate(() => { window.SimpleCAD.clearAll(); window.SimpleCAD.onboardAPI.dismiss(false); }); // 初回案内カードを隠す(フラグは保存しない)
      arg.page = page;
    }
    await withTimeout(c.fn(arg), c.timeoutMs || 3700000, c.id);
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
