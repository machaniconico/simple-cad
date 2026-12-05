// データ保全 3 件(保存⇔読込の上限 / 履歴の上限超 / 複数タブの上書き)受け入れテスト (R3 / DS-01..DS-47)
// 仕様: .omc/plans/data-safety-spec.md §10。DS-G1..G6 は受け入れファイルに含めない(マージ前ゲート)。実装者は編集禁止(誤りは基準作成側へ差し戻す)。
// 実行: node test/acceptance/data-safety.mjs
// 環境変数: DS_BROWSER=chromium|firefox|webkit(既定 chromium) / DS_ONLY=DS-12,DS-13(その ID だけ実行)
// 各チェックは独立したブラウザコンテキスト(localStorage も別)で実行する。複数タブの検査は同じコンテキストの別ページ(同一オリジン・storage イベント共有)。
// 127.0.0.1 の空きポートから ROOT を配信する(file:// は使わない)。
import { chromium, firefox, webkit } from 'playwright';
import { fileURLToPath } from 'url';
import { dirname, join, extname, normalize, sep } from 'path';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const ONLY = new Set((process.env.DS_ONLY || '').split(',').map(s => s.trim()).filter(Boolean));
const BROWSER = process.env.DS_BROWSER || 'chromium';

// ---------- 定数(仕様の文言をそのまま) ----------
const K = 'simplecad.autosave.v1', KB1 = 'simplecad.autosave.backup.v1', KB2 = 'simplecad.autosave.backup.2.v1', KB3 = 'simplecad.autosave.backup.3.v1';
const KM = 'simplecad.autosave.meta.v1', KB1M = 'simplecad.autosave.backup.meta.v1', KB2M = 'simplecad.autosave.backup.2.meta.v1', KB3M = 'simplecad.autosave.backup.3.meta.v1';
const M_HIST = '図面が大きいため、元に戻せるのは直前の1操作だけです';
const M_LOAD_BIG = 'JSONファイルが大きすぎます(16MB以下にしてください)';
const M_SAVE_BIG = '図面が大きすぎてJSON保存できません(16MB以下)。画像を減らしてください';
const C_ADOPT = 'このタブの未保存の変更は失われます。別のタブの内容を読み込みますか?';
const N_MSG = '別のタブでこの図面が更新されました。このタブの自動保存は止めています。';

// ---------- 判定ヘルパー ----------
const J = v => JSON.stringify(v);
function eq(actual, expected, label) { if (J(actual) !== J(expected)) throw new Error(`${label}: expected ${J(expected)} but got ${J(actual)}`); }
function ok(cond, label) { if (!cond) throw new Error(label); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, label, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`タイムアウト: ${label}`);
    await sleep(50);
  }
}
// Node 側の SIG(shapes)
const sigNode = shapes => { const r = []; for (let i = 0; i < shapes.length; i++) r[i] = shapes[i].type === 'line' ? 'line@' + shapes[i].y1 : shapes[i].type; return r; };

// ---------- ページ内の共通部品(全ページへ init で入れる。差し替え中でも配列メソッドを使わない) ----------
const BASE_INIT = `
window.__mk = s => s.k === 'rect' ? { id: 'r1', type: 'rect', x: 0, y: 0, w: 40, h: 30, stroke: '#000000', strokeWidth: 1, fill: null }
  : s.k === 'line' ? { id: s.id, type: 'line', x1: 0, y1: s.y, x2: 100, y2: s.y, stroke: '#000000', strokeWidth: 1 }
  : { id: s.id, type: 'image', x: 0, y: 0, w: 10, h: 10, opacity: 1, src: 'data:image/png;base64,' + 'A'.repeat(s.n) };
window.__foreign = (x, id, y) => { const o = JSON.parse(x); o.shapes.push(window.__mk({ k: 'line', id, y })); return JSON.stringify(o); };
window.__all8 = () => { const ks = ['simplecad.autosave.v1', 'simplecad.autosave.meta.v1', 'simplecad.autosave.backup.v1', 'simplecad.autosave.backup.meta.v1', 'simplecad.autosave.backup.2.v1', 'simplecad.autosave.backup.2.meta.v1', 'simplecad.autosave.backup.3.v1', 'simplecad.autosave.backup.3.meta.v1']; const r = []; for (let i = 0; i < ks.length; i++) r[i] = localStorage.getItem(ks[i]); return r; };
window.__sig = arr => { const r = []; for (let i = 0; i < arr.length; i++) r[i] = arr[i].type === 'line' ? 'line@' + arr[i].y1 : arr[i].type; return r; };
`;
const RECT_S = { k: 'rect' };
const LINE_S = (id, y) => ({ k: 'line', id, y });
const IMG_S = (id, n) => ({ k: 'img', id, n });
const IMG_BIG = id => IMG_S(id, 2100000);

// QUOTA(n) / QUOTA-STEAL(n)
const quotaScript = (n, steal) => `(() => {
  const ORIG_SET = Storage.prototype.setItem, ORIG_REM = Storage.prototype.removeItem;
  const totalExcept = k => { let t = 0; for (let i = 0; i < localStorage.length; i++) { const kk = localStorage.key(i); if (kk === k) continue; t += kk.length + (localStorage.getItem(kk) || '').length; } return t; };
  Storage.prototype.setItem = function (k, v) {
    if (this !== localStorage) return ORIG_SET.call(this, k, v);
    k = String(k); v = String(v);
    if (totalExcept(k) + k.length + v.length > ${n}) throw new DOMException('quota', 'QuotaExceededError');
    return ORIG_SET.call(this, k, v);
  };
  ${steal ? `Storage.prototype.removeItem = function (k) {
    k = String(k);
    const had = this === localStorage && window.__steal && (k === '${KB1}' || k === '${KB2}' || k === '${KB3}') && this.getItem(k) !== null;
    const r = ORIG_REM.call(this, k);
    if (had) {
      const t = totalExcept('zz.other');
      ORIG_SET.call(this, 'zz.other', 'x'.repeat(Math.max(0, ${n} - t - 'zz.other'.length)));
      window.__steal = false;
    }
    return r;
  };` : ''}
})();`;
const MUTE = `window.addEventListener('storage', e => { if (window.__mute) e.stopImmediatePropagation(); }, true);`;
const SWAP_READ = `(() => {
  const ORIG_GET = Storage.prototype.getItem, ORIG_SET = Storage.prototype.setItem;
  Storage.prototype.getItem = function (k) {
    if (this === localStorage && typeof window.__swap === 'string' && String(k) === '${K}') {
      const v = ORIG_GET.call(this, k);
      ORIG_SET.call(this, k, window.__swap);
      window.__swap = null;
      return v;
    }
    return ORIG_GET.call(this, k);
  };
})();`;

// ---------- ブラウザ操作 ----------
let URL_ROOT = '';
// HOLD-INIT: 起動(requestAnimationFrame で呼ばれる init)を __release() まで保留し、storage イベントの到着数を数える。そのページだけに登録する
const HOLD_INIT = `window.__q = []; window.__hold = true; window.__ev = 0;
const __o = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = cb => { if (window.__hold) { window.__q.push(cb); return 0; } return __o(cb); };
window.__release = () => { window.__hold = false; const q = window.__q; window.__q = []; for (const cb of q) __o(cb); };
window.addEventListener('storage', () => { window.__ev++; }, true);`;
async function openPage(ctx, errors, hold = false) {
  const page = await ctx.newPage();
  page.dlg = { mode: 'accept', log: [] };
  page.on('dialog', d => { page.dlg.log.push({ type: d.type(), message: d.message() }); return page.dlg.mode === 'dismiss' ? d.dismiss() : d.accept(); });
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  if (hold) await page.addInitScript(HOLD_INIT);
  await page.goto(URL_ROOT + '/index.html');
  if (hold) await page.waitForFunction(() => !!window.SimpleCAD, null, { timeout: 10000 });
  else await readyPage(page);
  return page;
}
async function readyPage(page) {
  await page.waitForFunction(() => !!window.SimpleCAD && document.getElementById('cv').style.cursor !== '', null, { timeout: 10000 }); // init 完了(カーソルが設定される)まで待つ
  // 初回案内カードを隠す。spec §10 は dismiss() だが、既定の remember=true は localStorage に ONBOARDING_KEY を書き、DS-12/13/24/25 の容量計算とキー集合を変える。dismiss(false) は画面上の処理が同じで、フラグだけ書かない
  await page.evaluate(() => { if (window.SimpleCAD.onboardAPI.visible()) window.SimpleCAD.onboardAPI.dismiss(false); });
}
const reload = async page => { await page.reload(); await readyPage(page); };
// 新フックが無い時は、全体を落とさずこのチェックだけを明確なメッセージで落とす
async function need(page, ...paths) {
  for (const p of paths) {
    const has = await page.evaluate(path => {
      let o = window.SimpleCAD;
      const parts = path.split('.');
      for (let i = 0; i < parts.length; i++) { if (o === null || o === undefined || !(parts[i] in Object(o))) return false; o = o[parts[i]]; }
      return typeof o === 'function';
    }, p);
    if (!has) throw new Error(`HOOK-MISSING: SimpleCAD.${p} が未実装`);
  }
}
const state = page => page.evaluate(() => window.__sig(window.SimpleCAD.state.shapes));
const stored = (page, key = K) => page.evaluate(k => { const r = localStorage.getItem(k); return r === null ? null : window.__sig(JSON.parse(r).shapes); }, key);
const getItem = (page, key) => page.evaluate(k => localStorage.getItem(k), key);
const toast = page => page.evaluate(() => document.getElementById('toast').textContent);
const clearToast = page => page.evaluate(() => { document.getElementById('toast').textContent = ''; });
const add = (page, spec) => page.evaluate(s => { window.SimpleCAD.addShape(window.__mk(s)); }, spec);
const addSave = (page, spec) => page.evaluate(s => { window.SimpleCAD.addShape(window.__mk(s)); return window.SimpleCAD.saveNow(); }, spec);
const addToast = (page, spec) => page.evaluate(s => { window.SimpleCAD.addShape(window.__mk(s)); return document.getElementById('toast').textContent; }, spec);
const saveNow = page => page.evaluate(() => window.SimpleCAD.saveNow());
const stats = page => page.evaluate(() => window.SimpleCAD.historyAPI.stats());
const disabled = (page, sel) => page.evaluate(s => document.querySelector(s).disabled, sel);
const diag = page => page.evaluate(() => window.SimpleCAD.supportDiagnostics().autosaveFailureLastName);
const noticeOf = (page, id = 'tabConflictNotice') => page.evaluate(i => { const el = document.getElementById(i); return { exists: !!el, hidden: el ? el.hidden : null, aria: el ? el.getAttribute('aria-hidden') : null }; }, id);
const isShown = n => n.exists && n.hidden === false && n.aria === 'false';
const isHiddenN = n => n.exists && n.hidden === true;
async function waitShown(page, ms = 3000) {
  try { await page.waitForFunction(() => { const e = document.getElementById('tabConflictNotice'); return !!e && e.hidden === false && e.getAttribute('aria-hidden') === 'false'; }, null, { timeout: ms }); }
  catch { throw new Error('#tabConflictNotice が表示にならない: ' + J(await noticeOf(page))); }
}
async function expectHidden(page, label) { const n = await noticeOf(page); ok(isHiddenN(n), `${label}: #tabConflictNotice は非表示(要素は存在)のはず: ${J(n)}`); }
async function expectShown(page, label) { const n = await noticeOf(page); ok(isShown(n), `${label}: #tabConflictNotice は表示のはず: ${J(n)}`); }
const conflict = page => page.evaluate(() => window.SimpleCAD.storageAPI.conflict());
const EV = (page, v) => page.evaluate(nv => window.dispatchEvent(new StorageEvent('storage', { key: 'simplecad.autosave.v1', oldValue: null, newValue: nv, storageArea: localStorage, url: location.href })), v);

async function SAVE(page, sel = '#btnSave') {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(sel)]);
  const bytes = await readFile(await dl.path());
  return { bytes, text: bytes.toString('utf8') };
}
async function noSave(page) {
  const got = page.waitForEvent('download', { timeout: 1500 }).then(() => true, () => false);
  await page.click('#btnSave');
  ok(!(await got), '保存されない(download が起きない)はず');
}
async function LOAD(page, buffer) {
  await page.evaluate(() => window.SimpleCAD.saveNow());
  await clearToast(page);
  await page.setInputFiles('#fileInput', { name: 'p.json', mimeType: 'application/json', buffer });
  const h = await page.waitForFunction(() => { const t = document.getElementById('toast').textContent; return /^(読み込み|JSONファイル)/.test(t) ? t : false; }, null, { timeout: 5000, polling: 25 });
  return await h.jsonValue();
}
const MIN_PROJECT = J({ format: 'simplecad.project', units: 'mm', version: 1, shapes: [{ id: 'r1', type: 'rect', x: 0, y: 0, w: 40, h: 30, stroke: '#000000', strokeWidth: 1, fill: null }] });
const IN_PROJECT = J({ format: 'simplecad.project', units: 'in', version: 1, shapes: [{ id: 'q1', type: 'line', x1: 0, y1: 5, x2: 100, y2: 5, stroke: '#000000', strokeWidth: 1 }] });
const padTo = (text, n) => { const b = Buffer.from(text, 'utf8'); ok(b.length <= n, 'PAD の基準が大きすぎる'); return Buffer.concat([b, Buffer.alloc(n - b.length, 0x20)]); };
const PAD = n => padTo(MIN_PROJECT, n);
const PAD_IN = n => padTo(IN_PROJECT, n);
async function fixS(page) { await page.evaluate(() => { window.SimpleCAD.clearAll(); window.SimpleCAD.addShape(window.__mk({ k: 'rect' })); }); }

async function pngQa(page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 730; c.height = 730;
    const g = c.getContext('2d'); const id = g.createImageData(730, 730);
    let v = 123456;
    for (let i = 0; i < id.data.length; i++) { v = (Math.imul(1664525, v) + 1013904223) >>> 0; id.data[i] = (i % 4 === 3) ? 255 : (v >>> 24); }
    g.putImageData(id, 0, 0);
    return c.toDataURL().split(',')[1];
  });
  const buf = Buffer.from(b64, 'base64');
  ok(buf.length >= 1700000 && buf.length <= 1870000, `PNG-QA の大きさが前提(1,700,000〜1,870,000 B)から外れた: ${buf.length}`);
  return buf;
}
async function insertPng(page, buf) {
  const n0 = await page.evaluate(() => window.SimpleCAD.shapeCount());
  await page.setInputFiles('#imgInput', { name: 'tracing.png', mimeType: 'image/png', buffer: buf });
  await page.waitForFunction(n => window.SimpleCAD.shapeCount() > n, n0, { timeout: 15000 });
}
async function canvasDrag(page, x1, y1, x2, y2) {
  const box = await (await page.$('#cv')).boundingBox();
  await page.mouse.move(box.x + x1, box.y + y1); await page.mouse.down();
  await page.mouse.move(box.x + (x1 + x2) / 2, box.y + (y1 + y2) / 2);
  await page.mouse.move(box.x + x2, box.y + y2); await page.mouse.up();
}
async function closeTab(page) {
  const closed = new Promise(r => page.once('close', r));
  await page.close({ runBeforeUnload: true });
  await Promise.race([closed, sleep(5000).then(() => { throw new Error('CLOSE: close イベントが来ない'); })]);
  await sleep(300);
}
// FILL(page, free): 模擬なしの実容量で空きを約 free 字にする
async function FILL(page, free) {
  const r = await page.evaluate(f => {
    const fits = n => { try { localStorage.setItem('zz.pad', 'あ'.repeat(n)); return true; } catch (e) { return false; } };
    let hi = 1;
    while (hi <= (1 << 26) && fits(hi)) hi *= 2;
    if (hi > (1 << 26)) return { error: '容量の上限が見つからない' };
    let lo = hi >> 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fits(mid)) lo = mid; else hi = mid; }
    const N = lo;
    if (N < 1000000) return { error: 'N < 1,000,000: ' + N };
    return { N, fit: fits(N - f) };
  }, free);
  ok(!r.error, 'FILL の前提不成立: ' + r.error);
  ok(r.fit, 'FILL: fits(N - free) が偽: N=' + r.N);
  return r.N;
}

// TWO-TABS / CONFLICT-B
async function twoTabs(env, ctx) {
  const A = await env.open(ctx);
  eq(await addSave(A, RECT_S), true, 'TWO-TABS: A の saveNow');
  const B = await env.open(ctx);
  eq(await state(B), ['rect'], 'TWO-TABS: B の state(前提)');
  return { A, B };
}
async function conflictB(env, ctx) {
  const t = await twoTabs(env, ctx);
  eq(await addSave(t.A, LINE_S('l1', 50)), true, 'CONFLICT-B: A の saveNow');
  await waitShown(t.B);
  return t;
}

// ---------- チェック登録 ----------
const checks = [];
const DS = (id, name, fn) => checks.push({ id, name, fn });

DS('DS-01', '履歴/上限超の後のUndoは直前の状態へ戻る', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, IMG_BIG('i1')); await add(page, IMG_BIG('i2')); await add(page, LINE_S('l1', 50));
  eq(await state(page), ['image', 'image', 'line@50'], '前提: Undo 前の state');
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, 'undo() の戻り値');
  eq(await state(page), ['image', 'image'], 'undo 後の state');
  eq(await page.evaluate(() => window.SimpleCAD.state.shapes.map(s => s.src.length)), [2100022, 2100022], '2 枚の src の長さ');
});

DS('DS-02', '履歴/上限超でもUndoの後はRedoできる', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, IMG_BIG('i1')); await add(page, IMG_BIG('i2')); await add(page, LINE_S('l1', 50));
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, 'undo() の戻り値');
  const a = await stats(page);
  ok(typeof a.maxChars === 'number' && typeof a.redoChars === 'number', '前提: stats に maxChars / redoChars がある: ' + J(a));
  ok(a.redo === 1 && a.redoChars > a.maxChars, `(a) redo === 1 かつ redoChars > maxChars: ${J(a)}`);
  eq(await disabled(page, '#btnRedo'), false, '#btnRedo.disabled');
  eq(await page.evaluate(() => window.SimpleCAD.redo()), true, 'redo() の戻り値');
  eq(await state(page), ['image', 'image', 'line@50'], 'redo 後の state');
  const b = await stats(page);
  ok(b.undo === 1 && b.undoChars > b.maxChars && b.redo === 0, `(b) undo === 1 かつ undoChars > maxChars かつ redo === 0: ${J(b)}`);
});

DS('DS-03', '履歴/上限超で残すのは最新1件で連続Undoは実在した状態だけを辿る', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, IMG_BIG('i1')); await add(page, IMG_BIG('i2')); await add(page, LINE_S('l1', 50)); await add(page, LINE_S('l2', 80));
  const s0 = await stats(page);
  ok(s0.undo === 1 && s0.undoChars > s0.maxChars, `Undo 前の stats.undo === 1 かつ undoChars > maxChars: ${J(s0)}`);
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, '1 回目の undo()');
  eq(await state(page), ['image', 'image', 'line@50'], '1 回目の undo 後の state');
  const s1 = await stats(page);
  ok(s1.undo === 0 && s1.redo === 1, `1 回目の直後の stats は undo 0 / redo 1: ${J(s1)}`);
  eq(await page.evaluate(() => window.SimpleCAD.undo()), false, '2 回目の undo()');
  eq(await state(page), ['image', 'image', 'line@50'], '2 回目の undo 後の state');
  eq(await disabled(page, '#btnUndo'), true, '#btnUndo.disabled');
});

DS('DS-04', '履歴/Undo先が上限内でも上限超の現在状態はRedoに残る', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, RECT_S); await add(page, IMG_BIG('i1'));
  await page.evaluate(() => { window.SimpleCAD.select('i1'); window.SimpleCAD.editAPI.duplicate(); });
  eq(await page.evaluate(() => window.SimpleCAD.shapeCount()), 3, '前提: 図形数');
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, '1 回目の undo()');
  eq(await state(page), ['rect', 'image'], '1 回目の undo 後の state');
  eq((await stats(page)).redo, 1, 'stats.redo');
  eq(await page.evaluate(() => window.SimpleCAD.redo()), true, 'redo()');
  eq(await state(page), ['rect', 'image', 'image'], 'redo 後の state');
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, '2 回目の undo()');
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, '3 回目の undo()');
  eq(await state(page), ['rect'], '最後の state');
});

DS('DS-05', '履歴/戻れる回数が1回に減った時だけ1度通知する', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, IMG_BIG('i1'));
  const a = await addToast(page, IMG_BIG('i2'));
  ok(a !== M_HIST, `(a) 2 枚目の時点で M-HIST を出さない: ${J(a)}`);
  const b = await addToast(page, LINE_S('l1', 50));
  eq(b, M_HIST, '(b) 線を足した時の toast');
  await clearToast(page);
  const c = await addToast(page, LINE_S('l2', 80));
  eq(c, '', '(c) 状態が続く間は再表示しない');
});

DS('DS-06', '履歴/実画像2枚と線のUndoとRedo(QA再現)', async ({ ctx, open }) => {
  const page = await open(ctx);
  const png = await pngQa(page);
  await insertPng(page, png); await insertPng(page, png);
  await page.click('[data-tool=line]');
  await canvasDrag(page, 200, 180, 400, 210);
  await until(async () => (await page.evaluate(() => window.SimpleCAD.shapeCount())) === 3, '線の確定(図形 3 個)');
  const types = () => page.evaluate(() => { const r = []; for (let i = 0; i < window.SimpleCAD.state.shapes.length; i++) r[i] = window.SimpleCAD.state.shapes[i].type; return r; });
  eq(await types(), ['image', 'image', 'line'], '線の後の type');
  await page.click('#btnUndo');
  eq(await types(), ['image', 'image'], 'Undo 後の type');
  eq(await disabled(page, '#btnRedo'), false, 'Undo 後の #btnRedo.disabled');
  await page.click('#btnRedo');
  eq(await types(), ['image', 'image', 'line'], 'Redo 後の type');
});

DS('DS-07', 'JSON/実画像3枚を保存して読み戻せる(QA再現)', async ({ ctx, open }) => {
  const page = await open(ctx);
  const png = await pngQa(page);
  await insertPng(page, png); await insertPng(page, png); await insertPng(page, png);
  const srcs = await page.evaluate(() => { const r = []; for (let i = 0; i < window.SimpleCAD.state.shapes.length; i++) r[i] = window.SimpleCAD.state.shapes[i].src; return r; });
  eq(srcs.length, 3, '前提: 画像 3 枚');
  const s = await SAVE(page);
  ok(s.bytes.length > 6000000 && s.bytes.length <= 16000000, `保存の大きさが 6,000,000 超 16,000,000 以下: ${s.bytes.length}`);
  await page.click('#btnNew');
  await until(async () => (await page.evaluate(() => window.SimpleCAD.shapeCount())) === 0, '#btnNew で図形 0 個');
  const t = await LOAD(page, s.bytes);
  eq(t, '読み込みました', 'LOAD の toast');
  eq(await state(page), ['image', 'image', 'image'], '読込後の type');
  const after = await page.evaluate(() => { const r = []; for (let i = 0; i < window.SimpleCAD.state.shapes.length; i++) r[i] = window.SimpleCAD.state.shapes[i].src; return r; });
  for (let i = 0; i < 3; i++) ok(after[i] === srcs[i], `${i + 1} 枚目の src が保存前と同じ`);
});

DS('DS-08', 'JSON/既定の上限は16000000バイトで境界は含み大きさ以外の検証は残る', async ({ ctx, open }) => {
  const page = await open(ctx);
  eq(await LOAD(page, PAD(16000000)), '読み込みました', '1 回目(ちょうど 16000000)の toast');
  eq(await state(page), ['rect'], '1 回目の state');
  await page.evaluate(() => window.SimpleCAD.clearAll());
  eq(await LOAD(page, PAD(16000001)), M_LOAD_BIG, '2 回目(16000001)の toast');
  eq(await page.evaluate(() => window.SimpleCAD.shapeCount()), 0, '2 回目の shapeCount');
  await add(page, RECT_S);
  eq(await LOAD(page, PAD_IN(16000000)), '読み込み失敗: 未対応の単位系です', '3 回目(単位 in)の toast');
  eq(await state(page), ['rect'], '3 回目の state(既存の図面が残る)');
});

DS('DS-09', 'JSON/保存と読込は同じ上限をバイト数で見る', async ({ ctx, open }) => {
  const page = await open(ctx);
  await need(page, 'fileInputAPI.setJsonMaxBytes', 'fileInputAPI.resetJsonMaxBytes');
  await fixS(page);
  const P = (await SAVE(page)).bytes.length;
  await page.evaluate(n => window.SimpleCAD.fileInputAPI.setJsonMaxBytes(n), P);
  const a = await SAVE(page);
  eq(a.bytes.length, P, '(a) の bytes.length');
  ok(a.text.includes('\n'), '(a) は整形(改行を含む)');
  await page.evaluate(() => window.SimpleCAD.clearAll());
  eq(await LOAD(page, a.bytes), '読み込みました', '1 回目の LOAD の toast');
  eq(await state(page), ['rect'], '1 回目の LOAD の state');
  await page.evaluate(n => window.SimpleCAD.fileInputAPI.setJsonMaxBytes(n), P - 1);
  await page.evaluate(() => window.SimpleCAD.clearAll());
  eq(await LOAD(page, a.bytes), M_LOAD_BIG, '2 回目の LOAD の toast');
  eq(await page.evaluate(() => window.SimpleCAD.shapeCount()), 0, '2 回目の shapeCount');
});

DS('DS-10', 'JSON/整形で上限を超える時はコンパクトで保存し読み戻せる', async ({ ctx, open }) => {
  const page = await open(ctx);
  await need(page, 'fileInputAPI.setJsonMaxBytes', 'fileInputAPI.resetJsonMaxBytes');
  await fixS(page);
  const p = await SAVE(page);
  await page.evaluate(n => window.SimpleCAD.fileInputAPI.setJsonMaxBytes(n), p.bytes.length - 1);
  const c = await SAVE(page);
  ok(!c.text.includes('\n'), '(c) はコンパクト(改行なし)');
  ok(c.bytes.length < p.bytes.length, `(c) は整形より小さい: ${c.bytes.length} / ${p.bytes.length}`);
  const cj = JSON.parse(c.text), pj = JSON.parse(p.text);
  delete cj.savedAt; delete pj.savedAt;
  eq(cj, pj, 'savedAt を除いた内容');
  await page.evaluate(() => window.SimpleCAD.clearAll());
  eq(await LOAD(page, c.bytes), '読み込みました', 'LOAD の toast');
  eq(await state(page), ['rect'], 'LOAD 後の state');
});

DS('DS-11', 'JSON/コンパクトでも超える時は保存を断り図面は残る', async ({ ctx, open }) => {
  const page = await open(ctx);
  await need(page, 'fileInputAPI.setJsonMaxBytes', 'fileInputAPI.resetJsonMaxBytes');
  await fixS(page);
  const C = await page.evaluate(() => new TextEncoder().encode(JSON.stringify(window.SimpleCAD.dumpJSON())).length);
  await page.evaluate(n => window.SimpleCAD.fileInputAPI.setJsonMaxBytes(n), C - 1);
  await clearToast(page);
  await noSave(page);
  eq(await toast(page), M_SAVE_BIG, '保存を断った時の toast');
  eq(await state(page), ['rect'], '図面は残る');
  await page.evaluate(() => window.SimpleCAD.fileInputAPI.resetJsonMaxBytes());
  const s = await SAVE(page);
  ok(s.text.includes('\n'), '2 回目は整形で保存される');
  eq(JSON.parse(s.text).shapes.length, 1, '2 回目の shapes.length');
});

DS('DS-12', '自動保存/容量不足では主スロットを優先しバックアップを退かす', async ({ newCtx, open }) => {
  const ctx = await newCtx([quotaScript(5000000, false)]);
  const page = await open(ctx);
  eq(await addSave(page, IMG_BIG('i1')), true, 's1');
  eq(await addSave(page, RECT_S), true, 's2');
  ok((await getItem(page, KB1)) !== null, '前提: s2 の後に KB1 が存在する');
  eq(await addSave(page, IMG_BIG('i2')), true, 's3');
  eq(await stored(page), ['image', 'rect', 'image'], 'stored');
  eq(await getItem(page, KB1), null, 'KB1');
  eq(await page.evaluate(() => document.getElementById('autosaveNotice').hidden), true, '#autosaveNotice.hidden');
});

DS('DS-13', '自動保存/失敗した保存は主スロットとバックアップを変えない', async ({ newCtx, open }) => {
  const ctx = await newCtx([quotaScript(2000000, false)]);
  const page = await open(ctx);
  eq(await addSave(page, RECT_S), true, '1 回目の saveNow');
  eq(await addSave(page, LINE_S('l1', 50)), true, '2 回目の saveNow');
  eq(await addSave(page, LINE_S('l2', 80)), true, '3 回目の saveNow');
  const keys = [K, KB1, KB2, KM, KB1M, KB2M];
  const before = []; for (const k of keys) before.push(await getItem(page, k));
  ok(before[0] !== null && before[1] !== null && before[2] !== null, '前提: K / KB1 / KB2 が存在する');
  eq(await getItem(page, KB3), null, '前提: KB3');
  eq(await addSave(page, IMG_BIG('i1')), false, 's');
  const after = []; for (const k of keys) after.push(await getItem(page, k));
  for (let i = 0; i < keys.length; i++) ok(before[i] === after[i], `${keys[i]} が控えと完全に一致`);
  eq([await getItem(page, KB3), await getItem(page, KB3M)], [null, null], 'KB3 とそのメタ');
  eq(await stored(page, KB1), ['rect', 'line@50'], 'stored(KB1)');
  eq(await stored(page, KB2), ['rect'], 'stored(KB2)');
  eq(await page.evaluate(() => document.getElementById('autosaveNotice').hidden), false, '#autosaveNotice.hidden');
  eq(await diag(page), 'QuotaExceededError', 'DIAG');
});

DS('DS-14', 'タブ/古いタブの全体表示は新しい図形を上書きしない(QA再現)', async ({ ctx, open, env }) => {
  const { A, B } = await twoTabs(env, ctx);
  eq(await addSave(A, LINE_S('l1', 50)), true, 'A の saveNow');
  await sleep(500);
  await B.click('#btnFit');
  await sleep(2000);
  eq(await stored(A), ['rect', 'line@50'], 'stored(A)');
  await reload(A);
  eq(await state(A), ['rect', 'line@50'], 'リロード後の state(A)');
  eq(await state(B), ['rect'], 'state(B)');
  await expectShown(B, 'B');
  eq(await B.evaluate(() => { const m = document.querySelector('#tabConflictNotice .msg'); return m ? m.textContent : null; }), N_MSG, 'B の .msg');
});

DS('DS-15', 'タブ/storageイベントが届かなくても保存の直前に検出する', async ({ newCtx, env }) => {
  const ctx = await newCtx([MUTE]);
  const { A, B } = await twoTabs(env, ctx);
  await B.evaluate(() => { window.__mute = true; });
  eq(await addSave(A, LINE_S('l1', 50)), true, 'A の saveNow');
  await sleep(500);
  await expectHidden(B, '(a)');
  await need(B, 'storageAPI.conflict');
  eq(await B.evaluate(() => { window.SimpleCAD.fitView(); return window.SimpleCAD.saveNow(); }), false, 's');
  await expectShown(B, '(b)');
  eq(await stored(B), ['rect', 'line@50'], 'stored');
  eq(await conflict(B), true, 'conflict()');
});

DS('DS-16', 'タブ/別タブの表示だけの保存は競合にしない', async ({ ctx, env }) => {
  const { A, B } = await twoTabs(env, ctx);
  await B.click('#btnFit');
  eq(await saveNow(B), true, 'B の saveNow');
  await sleep(500);
  await expectHidden(A, 'A');
  await need(A, 'storageAPI.conflict');
  eq(await conflict(A), false, 'A の conflict()');
  eq(await addSave(A, LINE_S('l1', 50)), true, 'A の saveNow(s)');
  eq(await stored(A), ['rect', 'line@50'], 'stored(A)');
  await waitShown(B);
});

DS('DS-17', 'タブ/最新を読み込むで別タブの内容になり保存を再開する', async ({ ctx, env }) => {
  const { A, B } = await conflictB(env, ctx);
  B.dlg.log = [];
  await B.click('#tabConflictLoad');
  await until(async () => (await state(B)).length === 2, 'B が最新を読み込む');
  eq(B.dlg.log.length, 0, 'ダイアログは出ない');
  eq(await state(B), ['rect', 'line@50'], 'state(B)');
  await expectHidden(B, 'B');
  eq(await toast(B), '別のタブの内容を読み込みました', 'TOAST');
  eq(await disabled(B, '#btnUndo'), true, '#btnUndo.disabled');
  eq(await addSave(B, LINE_S('l2', 80)), true, 's');
  eq(await stored(B), ['rect', 'line@50', 'line@80'], 'stored');
  await waitShown(A);
});

DS('DS-18', 'タブ/未保存の変更がある時の読み込みは確認しキャンセルで何も変えない', async ({ ctx, env }) => {
  const { B } = await conflictB(env, ctx);
  eq(await addSave(B, LINE_S('b1', 80)), false, 'B の saveNow(競合で止まる)');
  B.dlg.mode = 'dismiss'; B.dlg.log = [];
  await B.click('#tabConflictLoad');
  await sleep(300);
  eq(B.dlg.log.length, 1, '1 回目のダイアログ数');
  eq(B.dlg.log[0].message, C_ADOPT, '1 回目のダイアログの文言');
  eq(await state(B), ['rect', 'line@80'], '1 回目の state(B)');
  await expectShown(B, '1 回目の B');
  eq(await stored(B), ['rect', 'line@50'], '1 回目の stored');
  B.dlg.mode = 'accept';
  await B.click('#tabConflictLoad');
  await until(async () => (await state(B))[1] === 'line@50', '2 回目で最新を読み込む');
  eq(await state(B), ['rect', 'line@50'], '2 回目の state(B)');
  await expectHidden(B, '2 回目の B');
});

DS('DS-19', 'タブ/このタブで上書きは相手の内容を直前バックアップに残し相手へ通知する', async ({ ctx, env }) => {
  const { A, B } = await conflictB(env, ctx);
  eq(await addSave(B, LINE_S('b1', 80)), false, 's');
  eq(await stored(B), ['rect', 'line@50'], '(a)');
  await B.click('#tabConflictKeep');
  await until(async () => J(await stored(B)) === J(['rect', 'line@80']), '(b) B の内容で保存される');
  eq(await stored(B), ['rect', 'line@80'], '(b)');
  eq(await stored(B, KB1), ['rect', 'line@50'], '(c)');
  await expectHidden(B, 'B');
  eq(await toast(B), 'このタブの内容で保存しました', 'TOAST');
  await waitShown(A);
});

DS('DS-20', 'タブ/競合中に保存を止めた変更がある時だけ離脱を警告する', async ({ ctx, env }) => {
  const { B } = await conflictB(env, ctx);
  const warn = () => B.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  await expectShown(B, '(a) の時点の B');
  eq(await warn(), false, '(a)');
  await B.evaluate(() => { window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'b1', y: 80 })); window.SimpleCAD.saveNow(); });
  await expectShown(B, '(b) の時点の B');
  eq(await warn(), true, '(b)');
});

DS('DS-21', 'タブ/競合中のJSON保存はこのタブの内容を書き出す', async ({ ctx, env }) => {
  const { B } = await conflictB(env, ctx);
  await B.evaluate(() => { window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'b1', y: 80 })); window.SimpleCAD.saveNow(); });
  const d = await SAVE(B, '#tabConflictDownload');
  const j = JSON.parse(d.text);
  eq(sigNode(j.shapes), ['rect', 'line@80'], 'ファイルの SIG(shapes)');
  eq(j.version, 1, 'version');
  eq(await stored(B), ['rect', 'line@50'], 'stored');
  await expectShown(B, 'B');
});

DS('DS-22', 'タブ/別タブが主スロットを消した時は競合にせず保存できる', async ({ ctx, env }) => {
  const { A, B } = await twoTabs(env, ctx);
  await A.evaluate(k => localStorage.removeItem(k), K);
  await sleep(500);
  await expectHidden(B, 'B');
  await need(B, 'storageAPI.conflict');
  eq(await conflict(B), false, 'conflict()');
  eq(await addSave(B, LINE_S('l1', 50)), true, 's');
  eq(await stored(B), ['rect', 'line@50'], 'stored');
});

DS('DS-23', '堅牢性/配列メソッドを壊しても履歴と競合検出が動く', async ({ ctx, open }) => {
  const page = await open(ctx);
  await need(page, 'storageAPI.conflict', 'storageAPI.syncBase');
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  await page.evaluate(k => {
    const o = JSON.parse(localStorage.getItem(k));
    o.shapes.push(window.__mk({ k: 'line', id: 'x1', y: 50 }));
    window.__F = JSON.stringify(o);
  }, K);
  // HOSTILE: 差し替え中はこの 5 つを使わない。結果は文字列・真偽で持ち出す
  const raw = await page.evaluate(() => {
    const P = Array.prototype, names = ['map', 'filter', 'includes', 'some', 'every'];
    const orig = {};
    for (const n of names) orig[n] = P[n];
    const out = { errors: '', u: null, t: '', r: null, s1: null, c: null, s2: null };
    try {
      for (const n of names) P[n] = function () { throw new Error('HOSTILE:' + n); };
      const S = window.SimpleCAD;
      try {
        S.addShape(window.__mk({ k: 'img', id: 'i1', n: 2100000 }));
        S.addShape(window.__mk({ k: 'img', id: 'i2', n: 2100000 }));
        S.addShape(window.__mk({ k: 'line', id: 'l1', y: 80 }));
        out.u = S.undo();
        let t = '';
        for (let i = 0; i < S.state.shapes.length; i++) t += (i ? ',' : '') + S.state.shapes[i].type;
        out.t = t;
        out.r = S.redo();
        localStorage.setItem('simplecad.autosave.v1', window.__F);
        out.s1 = S.saveNow();
        out.c = S.storageAPI.conflict();
        S.storageAPI.syncBase();
        out.s2 = S.saveNow();
      } catch (e) { out.errors += String(e && e.message) + ';'; }
    } finally {
      for (const n of names) P[n] = orig[n];
    }
    return out;
  });
  eq(raw.errors, '', '例外');
  eq(raw.u, true, 'u');
  eq(raw.t, 'rect,image,image', 't');
  eq(raw.r, true, 'r');
  eq(raw.s1, false, 's1');
  eq(raw.c, true, 'c');
  eq(raw.s2, true, 's2');
  eq(await stored(page), ['rect', 'image', 'image', 'line@80'], 'HOSTILE を戻した後の stored');
});

DS('DS-24', '自動保存/模擬なしの実容量でも主スロット優先と失敗時の無変更が成り立つ', async ({ newCtx, open }) => {
  // 前半
  const c1 = await newCtx([]);
  const p1 = await open(c1);
  const img = (id) => IMG_S(id, 300000);
  eq(await addSave(p1, img('i1')), true, '前半 s1');
  eq(await addSave(p1, RECT_S), true, '前半 s2');
  ok((await getItem(p1, KB1)) !== null, '前提: s2 の後に KB1 が存在する');
  await FILL(p1, 100000);
  eq(await addSave(p1, img('i2')), true, '前半 s3');
  eq(await stored(p1), ['image', 'rect', 'image'], '前半 stored');
  eq(await getItem(p1, KB1), null, '前半 KB1');
  eq(await p1.evaluate(() => document.getElementById('autosaveNotice').hidden), true, '前半 #autosaveNotice.hidden');
  // 後半
  const c2 = await newCtx([]);
  const p2 = await open(c2);
  eq(await addSave(p2, RECT_S), true, '後半 1 回目');
  eq(await addSave(p2, LINE_S('l1', 50)), true, '後半 2 回目');
  eq(await addSave(p2, LINE_S('l2', 80)), true, '後半 3 回目');
  await FILL(p2, 100000);
  const keys = [K, KB1, KB2, KM, KB1M, KB2M];
  const before = []; for (const k of keys) before.push(await getItem(p2, k));
  ok(before[0] !== null && before[1] !== null && before[2] !== null, '前提: K / KB1 / KB2 が存在する');
  const padLen = await p2.evaluate(() => localStorage.getItem('zz.pad').length);
  eq(await addSave(p2, img('i1')), false, '後半 s');
  const after = []; for (const k of keys) after.push(await getItem(p2, k));
  for (let i = 0; i < keys.length; i++) ok(before[i] === after[i], `後半 ${keys[i]} が控えと完全に一致`);
  eq([await getItem(p2, KB3), await getItem(p2, KB3M)], [null, null], '後半 KB3 とそのメタ');
  eq(await p2.evaluate(() => localStorage.getItem('zz.pad').length), padLen, '後半 zz.pad の長さ');
  eq(await p2.evaluate(() => document.getElementById('autosaveNotice').hidden), false, '後半 #autosaveNotice.hidden');
  eq(await diag(p2), 'QuotaExceededError', '後半 DIAG');
});

DS('DS-25', '自動保存/退避後に書き戻せない世代があっても主スロットと新しい世代は残る', async ({ newCtx, open }) => {
  const ctx = await newCtx([quotaScript(2000000, true)]);
  const page = await open(ctx);
  eq(await addSave(page, RECT_S), true, '1 回目');
  eq(await addSave(page, LINE_S('l1', 50)), true, '2 回目');
  eq(await addSave(page, LINE_S('l2', 80)), true, '3 回目');
  const keys = [K, KM, KB1, KB1M];
  const before = []; for (const k of keys) before.push(await getItem(page, k));
  ok(before[0] !== null && before[2] !== null, '前提: K / KB1 が存在する');
  ok((await getItem(page, KB2)) !== null, '前提: KB2 が存在する(退避の対象)');
  await page.evaluate(() => { window.__steal = true; });
  eq(await addSave(page, IMG_BIG('i1')), false, 's');
  const after = []; for (const k of keys) after.push(await getItem(page, k));
  for (let i = 0; i < keys.length; i++) ok(before[i] === after[i], `${keys[i]} が控えと完全に一致`);
  eq(await stored(page, KB1), ['rect', 'line@50'], 'stored(KB1)');
  eq([await getItem(page, KB2), await getItem(page, KB2M)], [null, null], 'KB2 とそのメタ(欠番を作らない)');
  ok((await getItem(page, 'zz.other')) !== null, 'zz.other が存在する(別タブが空きを使い切った)');
  eq(await page.evaluate(() => window.__steal), false, 'window.__steal');
  eq(await page.evaluate(() => document.getElementById('autosaveNotice').hidden), false, '#autosaveNotice.hidden');
  eq(await diag(page), 'QuotaExceededError', 'DIAG');
});

DS('DS-26', '自動保存/第1世代が空でも第2世代から復元する', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const R = await getItem(page, K);
  ok(R !== null, '前提: K が存在する');
  await page.evaluate(([k2, r]) => { localStorage.clear(); localStorage.setItem(k2, r); }, [KB2, R]);
  await clearToast(page);
  eq(await page.evaluate(() => window.SimpleCAD.reloadFromStore()), true, 'reloadFromStore()');
  eq(await state(page), ['rect'], 'state');
  eq(await getItem(page, K), R, 'getItem(K)');
  eq(await toast(page), '2世代前の自動保存バックアップから復元しました', 'TOAST');
  eq(await addSave(page, LINE_S('l1', 50)), true, 's');
  eq(await stored(page), ['rect', 'line@50'], 'stored');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), false, 'conflict()');
});

DS('DS-27', 'タブ/遅れて届いたstorageイベントは現在値で判定する', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const Y = await getItem(page, K);
  const X = await page.evaluate(y => { const o = JSON.parse(y); o.shapes.push(window.__mk({ k: 'line', id: 'x1', y: 50 })); return JSON.stringify(o); }, Y);
  ok(X !== Y, '前提: X と Y が違う');
  await EV(page, X);
  await sleep(100);
  await expectHidden(page, '(a)');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), false, 'c1');
  eq(await getItem(page, K), Y, 'g1');
  eq(await addSave(page, LINE_S('l1', 80)), true, 's1');
  const Z = await page.evaluate(k => { const o = JSON.parse(localStorage.getItem(k)); o.shapes.push(window.__mk({ k: 'line', id: 'x2', y: 90 })); return JSON.stringify(o); }, K);
  await page.evaluate(([k, z]) => localStorage.setItem(k, z), [K, Z]);
  await EV(page, Y);
  await waitShown(page);
  eq(await conflict(page), true, 'c2');
  eq(await saveNow(page), false, 's2');
  eq(await getItem(page, K), Z, 'g2');
});

DS('DS-28', 'タブ/読んだ直後に別タブが書いても読んだ内容を基準にする', async ({ newCtx, open }) => {
  const ctx = await newCtx([SWAP_READ]);
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  await page.evaluate(k => {
    const x = localStorage.getItem(k);
    const o = JSON.parse(x); o.shapes.push(window.__mk({ k: 'line', id: 'l1', y: 50 }));
    window.__swap = JSON.stringify(o);
  }, K);
  eq(await page.evaluate(() => window.SimpleCAD.reloadFromStore()), true, 'reloadFromStore()');
  eq(await page.evaluate(() => window.__swap), null, 'w(差し替えが働いた)');
  eq(await state(page), ['rect'], '(a)');
  eq(await page.evaluate(() => { window.SimpleCAD.fitView(); return window.SimpleCAD.saveNow(); }), false, 's');
  await expectShown(page, 'NOTICE');
  eq(await stored(page), ['rect', 'line@50'], 'stored');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), true, 'conflict()');
});

DS('DS-29', 'タブ/保留中の保存を持つ古いタブを閉じても新しい図形を上書きしない', async ({ newCtx, env }) => {
  // 前半(競合なし): 保留中の編集は離脱時に保存される(現行どおり)
  const c1 = await newCtx([MUTE]);
  const t1 = await twoTabs(env, c1);
  await t1.B.click('#btnFit');
  await add(t1.B, LINE_S('b1', 80));
  await closeTab(t1.B);
  eq(await stored(t1.A), ['rect', 'line@80'], '前半 stored(A)');
  // 後半(競合)
  const c2 = await newCtx([MUTE]);
  const t2 = await twoTabs(env, c2);
  await t2.B.evaluate(() => { window.__mute = true; });
  eq(await addSave(t2.A, LINE_S('l1', 50)), true, '後半 A の saveNow');
  await t2.B.click('#btnFit');
  await add(t2.B, LINE_S('b1', 80));
  await closeTab(t2.B);
  eq(await stored(t2.A), ['rect', 'line@50'], '後半 stored(A)');
  await reload(t2.A);
  eq(await state(t2.A), ['rect', 'line@50'], '後半 リロード後の state(A)');
});

DS('DS-30', 'タブ/保存タイマーの前に最新を読み込むを押しても確認する', async ({ ctx, env }) => {
  const { B } = await conflictB(env, ctx);
  B.dlg.mode = 'dismiss'; B.dlg.log = [];
  await B.evaluate(() => { window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'b1', y: 80 })); document.getElementById('tabConflictLoad').click(); });
  await sleep(300);
  eq(B.dlg.log.length, 1, '1 回目のダイアログ数');
  eq(B.dlg.log[0].message, C_ADOPT, '1 回目のダイアログの文言');
  eq(await state(B), ['rect', 'line@80'], '1 回目の state(B)');
  await expectShown(B, '1 回目の B');
  eq(await stored(B), ['rect', 'line@50'], '1 回目の stored(B)');
  B.dlg.mode = 'accept';
  await B.click('#tabConflictLoad');
  await until(async () => (await state(B))[1] === 'line@50', '2 回目で最新を読み込む');
  eq(await state(B), ['rect', 'line@50'], '2 回目の state(B)');
  await expectHidden(B, '2 回目の B');
});

DS('DS-31', '自動保存/主スロットが壊れていて第1世代が空でも第2世代から復元する', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const R = await getItem(page, K);
  ok(R !== null, '前提: K が存在する');
  await page.evaluate(([k, k2, r]) => { localStorage.clear(); localStorage.setItem(k, '{"shapes":'); localStorage.setItem(k2, r); }, [K, KB2, R]);
  await clearToast(page);
  eq(await page.evaluate(() => window.SimpleCAD.reloadFromStore()), true, 'reloadFromStore()');
  eq(await state(page), ['rect'], 'state');
  eq(await getItem(page, K), R, 'getItem(K)');
  const C = await page.evaluate(() => JSON.parse(localStorage.getItem('simplecad.autosave.corrupt.v1')));
  eq(C.raw, '{"shapes":', 'C.raw(壊れた主スロットは隔離に残る)');
  eq(await toast(page), '2世代前の自動保存バックアップから復元しました', 'TOAST');
  eq(await addSave(page, LINE_S('l1', 50)), true, 's');
  eq(await stored(page), ['rect', 'line@50'], 'stored');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), false, 'conflict()');
});

// DS-32 / DS-33 共通: localStorage の getter を投げさせて reloadFromStore() を呼び、必ず元へ戻す
const reloadWithStorageDown = page => page.evaluate(() => {
  const D = Object.getOwnPropertyDescriptor(window, 'localStorage');
  let r = null;
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('storage disabled', 'SecurityError'); } });
    r = window.SimpleCAD.reloadFromStore();
  } finally {
    if (D) Object.defineProperty(window, 'localStorage', D); else delete window.localStorage;
  }
  return r;
});

DS('DS-32', 'タブ/読み取りに失敗した再読込は基準を変えない', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const X = await getItem(page, K);
  eq(await reloadWithStorageDown(page), false, 'r');
  eq(await getItem(page, K), X, 'g');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), false, 'c1');
  eq(await addSave(page, LINE_S('l1', 50)), true, 's');
  eq(await conflict(page), false, 'c2');
  await expectHidden(page, 'NOTICE');
});

DS('DS-33', 'タブ/読み取り失敗の間に別タブが書いていれば上書きしない', async ({ ctx, open }) => {
  const page = await open(ctx);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const X = await getItem(page, K);
  eq(await reloadWithStorageDown(page), false, '前提: 読み取り失敗の reloadFromStore()');
  const Y = await page.evaluate(x => { const o = JSON.parse(x); o.shapes.push(window.__mk({ k: 'line', id: 'l2', y: 70 })); const y = JSON.stringify(o); localStorage.setItem('simplecad.autosave.v1', y); return y; }, X);
  ok(Y !== X, '前提: Y と X が違う');
  await need(page, 'storageAPI.conflict');
  eq(await addSave(page, LINE_S('l1', 50)), false, 's');
  eq(await getItem(page, K), Y, 'getItem(K)');
  eq(await conflict(page), true, 'conflict()');
  await waitShown(page);
});

// DS-34..41 共通の部品
const all8 = page => page.evaluate(() => window.__all8());
const autosaveHidden = page => page.evaluate(() => document.getElementById('autosaveNotice').hidden);
// ALL8 の控えと比べる(8 要素とも ===)
const same8 = (a, b, label) => { for (let i = 0; i < 8; i++) ok(a[i] === b[i], `${label}: ALL8[${i}] が一致しない`); };
// GETFAIL: which は 'save'(saveNow)か 'sync'(storageAPI.syncBase)
const getFail = (page, keys, limit, which) => page.evaluate(({ keys, limit, which }) => {
  const ORIG = Storage.prototype.getItem; let n = 0;
  Storage.prototype.getItem = function (k) {
    if (keys.indexOf(String(k)) >= 0 && (limit === 'always' || n < limit)) { n++; throw new Error('getItem failed'); }
    return ORIG.call(this, k);
  };
  let r;
  try { r = which === 'save' ? window.SimpleCAD.saveNow() : window.SimpleCAD.storageAPI.syncBase(); } finally { Storage.prototype.getItem = ORIG; }
  return { r, n };
}, { keys, limit, which });
// SETFAIL: keys が null なら全キー。saveNow の戻り値を返す
const setFail = (page, keys) => page.evaluate(keys => {
  const ORIG = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (keys === null || keys.indexOf(String(k)) >= 0) throw new DOMException('denied', 'SecurityError');
    return ORIG.call(this, k, v);
  };
  try { return window.SimpleCAD.saveNow(); } finally { Storage.prototype.setItem = ORIG; }
}, keys);
// 追加 + ALL8 の控え + toast 消去を 1 回の evaluate で行う(自動保存タイマーに先を越されないため)
const addAll8 = (page, spec) => page.evaluate(sp => { window.SimpleCAD.addShape(window.__mk(sp)); const r = window.__all8(); document.getElementById('toast').textContent = ''; return r; }, spec);
const foreignWrite = (page, x, id, y) => page.evaluate(([x, id, y]) => { const v = window.__foreign(x, id, y); localStorage.setItem('simplecad.autosave.v1', v); return v; }, [x, id, y]);
const freshPage = async (newCtx, open) => open(await newCtx([]));

DS('DS-34', 'タブ/保存直前の読み取りが1回失敗しても新しい図形を上書きしない(Codex再現)', async ({ newCtx, open }) => {
  const page = await freshPage(newCtx, open);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const X = await getItem(page, K);
  const Y = await foreignWrite(page, X, 'l2', 70);
  const a0 = await addAll8(page, LINE_S('l1', 50));
  ok(a0[0] === Y, '前提: a0[0] === Y');
  const g = await getFail(page, [K], 1, 'save');
  eq(g.n, 1, 'n(投げた回数)');
  eq(g.r, false, 's1');
  const a1 = await all8(page);
  same8(a0, a1, 'a1');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), false, 'c1');
  const t1 = await toast(page);
  ok(t1.includes('自動保存に失敗'), `t1 は「自動保存に失敗」を含む: ${J(t1)}`);
  eq(await autosaveHidden(page), false, 'h1');
  eq(await saveNow(page), false, 's2');
  eq(await getItem(page, K), Y, 'g2');
  eq(await conflict(page), true, 'c2');
  await expectShown(page, 'NOTICE');
});

DS('DS-35', '自動保存/主スロットを読めない間は書かず読めるようになれば保存を再開する', async ({ newCtx, open }) => {
  const page = await freshPage(newCtx, open);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const a0 = await addAll8(page, LINE_S('l1', 50));
  const g = await getFail(page, [K, KM], 'always', 'save');
  ok(g.n >= 1, `n ≥ 1: ${g.n}`);
  eq(g.r, false, 's1');
  same8(a0, await all8(page), 'a1');
  const t1 = await toast(page);
  ok(t1.includes('自動保存に失敗'), `t1 は「自動保存に失敗」を含む: ${J(t1)}`);
  eq(await autosaveHidden(page), false, 'h1');
  await need(page, 'storageAPI.conflict');
  eq(await conflict(page), false, 'c1');
  await clearToast(page);
  eq(await saveNow(page), true, 's2');
  eq(await stored(page), ['rect', 'line@50'], 'stored');
  const t2 = await toast(page);
  ok(t2.includes('自動保存を再開'), `t2 は「自動保存を再開」を含む: ${J(t2)}`);
  eq(await autosaveHidden(page), true, 'h2');
  eq(await conflict(page), false, 'c2');
});

DS('DS-36', '自動保存/容量不足以外の書き込み失敗ではバックアップを退かさない', async ({ newCtx, open }) => {
  const page = await freshPage(newCtx, open);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '1 回目');
  eq(await addSave(page, LINE_S('l1', 50)), true, '2 回目');
  eq(await addSave(page, LINE_S('l2', 70)), true, '3 回目');
  ok((await getItem(page, KB1)) !== null && (await getItem(page, KB2)) !== null, '前提: KB1 と KB2 が存在する');
  const a0 = await addAll8(page, LINE_S('l3', 90));
  eq(await setFail(page, null), false, 's1');
  same8(a0, await all8(page), 'a1');
  eq(await diag(page), 'SecurityError', 'd1');
  eq(await setFail(page, [K]), false, 's2');
  same8(a0, await all8(page), 'a2');
});

DS('DS-37', 'タブ/保存に失敗した変更がある競合タブの読み込みは確認しキャンセルで何も変えない', async ({ newCtx, env }) => {
  const ctx = await newCtx([quotaScript(2000000, false)]);
  const { A, B } = await twoTabs(env, ctx);
  eq(await addSave(B, IMG_BIG('i1')), false, 'sB');
  eq(await addSave(A, LINE_S('l1', 50)), true, 'sA');
  await waitShown(B);
  const Y = await getItem(B, K);
  B.dlg.mode = 'dismiss'; B.dlg.log = [];
  await B.click('#tabConflictLoad');
  await sleep(300);
  eq(B.dlg.log.length, 1, 'ダイアログ数');
  eq(B.dlg.log[0].message, C_ADOPT, 'ダイアログの文言');
  eq(await state(B), ['rect', 'image'], 'state(B)');
  await expectShown(B, 'B');
  await need(B, 'storageAPI.conflict');
  eq(await conflict(B), true, 'conflict()');
  eq(await getItem(B, K), Y, 'getItem(K)');
});

DS('DS-38', 'タブ/最新を読み込むが読めなかった時は図面と通知を残す', async ({ ctx, env }) => {
  const { B } = await conflictB(env, ctx);
  eq(await addSave(B, LINE_S('b1', 80)), false, 'B の saveNow');
  await B.evaluate(([ks, k]) => { for (let i = 0; i < ks.length; i++) localStorage.removeItem(ks[i]); localStorage.setItem(k, '{"shapes":'); }, [[KB1, KB1M, KB2, KB2M, KB3, KB3M], K]);
  B.dlg.mode = 'accept'; B.dlg.log = [];
  await clearToast(B);
  await B.click('#tabConflictLoad');
  await until(async () => (await toast(B)) !== '', 'B の toast', 3000);
  await sleep(300);
  eq(B.dlg.log.length, 1, 'ダイアログ数');
  eq(B.dlg.log[0].message, C_ADOPT, 'ダイアログの文言');
  eq(await state(B), ['rect', 'line@80'], 'state(B)');
  await expectShown(B, 'B');
  eq(await conflict(B), true, 'conflict()');
  eq(await toast(B), '別のタブの内容を読み込めませんでした', 'TOAST');
});

DS('DS-39', 'タブ/内容の比較は保存データ全体で行い除くのはsavedAtとviewだけ', async ({ newCtx, open }) => {
  // (1) 版だけ違う
  const p1 = await freshPage(newCtx, open);
  await p1.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(p1, RECT_S), true, '(1) 準備の saveNow');
  const Y1 = await p1.evaluate(() => { const o = JSON.parse(localStorage.getItem('simplecad.autosave.v1')); if (o.version !== 1) return null; o.version = 2; const y = JSON.stringify(o); localStorage.setItem('simplecad.autosave.v1', y); return y; });
  ok(Y1 !== null, '前提: o.version === 1');
  eq(await addSave(p1, LINE_S('l1', 50)), false, '(1) s1');
  eq(await getItem(p1, K), Y1, '(1) getItem(K)');
  await need(p1, 'storageAPI.conflict');
  eq(await conflict(p1), true, '(1) conflict()');
  await expectShown(p1, '(1)');
  // (2) 本文に目印
  const p2 = await freshPage(newCtx, open);
  await p2.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await p2.evaluate(() => { window.SimpleCAD.addShape({ id: 't1', type: 'text', x: 0, y: 0, text: '],"view":{}', fontSize: 12, stroke: '#000000', strokeWidth: 1, fill: null }); return window.SimpleCAD.saveNow(); }), true, '(2) 準備の saveNow');
  const X2 = await getItem(p2, K);
  ok(JSON.parse(X2).shapes[0].text === '],"view":{}', '前提: shapes[0].text が目印');
  const Y2 = await foreignWrite(p2, X2, 'l2', 70);
  eq(await addSave(p2, LINE_S('l1', 50)), false, '(2) s2');
  eq(await getItem(p2, K), Y2, '(2) getItem(K)');
  eq(await conflict(p2), true, '(2) conflict()');
  await expectShown(p2, '(2)');
  // (3) savedAt と view だけ違う
  const p3 = await freshPage(newCtx, open);
  await p3.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(p3, RECT_S), true, '(3) 準備の saveNow');
  const X3 = await getItem(p3, K);
  const Y3 = await p3.evaluate(() => { const o = JSON.parse(localStorage.getItem('simplecad.autosave.v1')); o.savedAt = '2000-01-01T00:00:00.000Z'; o.view = {}; const y = JSON.stringify(o); localStorage.setItem('simplecad.autosave.v1', y); return y; });
  ok(Y3 !== X3, '前提: Y3 !== X3');
  eq(await addSave(p3, LINE_S('l1', 50)), true, '(3) s3');
  eq(await stored(p3), ['rect', 'line@50'], '(3) stored');
  eq(await conflict(p3), false, '(3) conflict()');
  await expectHidden(p3, '(3)');
});

DS('DS-40', 'タブ/競合中に読めなかった基準合わせは基準を変えない', async ({ newCtx, open }) => {
  const page = await freshPage(newCtx, open);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, '準備の saveNow');
  const X = await getItem(page, K);
  const Y = await foreignWrite(page, X, 'l2', 70);
  await EV(page, Y);
  await waitShown(page);
  await need(page, 'storageAPI.conflict', 'storageAPI.syncBase');
  eq(await conflict(page), true, '前提: conflict()');
  const g = await getFail(page, [K], 'always', 'sync');
  ok(g.n >= 1, `n ≥ 1: ${g.n}`);
  eq(await addSave(page, LINE_S('l1', 50)), false, 's');
  eq(await getItem(page, K), Y, 'getItem(K)');
  eq(await conflict(page), true, 'conflict()');
  await expectShown(page, 'NOTICE');
});

DS('DS-41', '履歴/上限超の通知は解除の後に再び上限超になれば再表示する', async ({ newCtx, open }) => {
  const page = await freshPage(newCtx, open);
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, IMG_BIG('i1')); await add(page, IMG_BIG('i2'));
  await clearToast(page);
  eq(await addToast(page, LINE_S('l1', 50)), M_HIST, '(a)');
  eq(await page.evaluate(() => window.SimpleCAD.undo()), true, 'u');
  eq((await stats(page)).undo, 0, 'n');
  await clearToast(page);
  eq(await addToast(page, LINE_S('l2', 80)), M_HIST, '(b)');
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  await add(page, IMG_BIG('i1')); await add(page, IMG_BIG('i2'));
  await clearToast(page);
  eq(await addToast(page, LINE_S('l1', 50)), M_HIST, '(c)');
});

// DS-42..45 共通: SEED / FAULT
async function seed(newCtx, open, gens) {
  const page = await open(await newCtx([]));
  await page.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(page, RECT_S), true, 'SEED: 1 回目の saveNow');
  const X1 = await getItem(page, K), M1 = await getItem(page, KM);
  eq(await addSave(page, LINE_S('l1', 50)), true, 'SEED: 2 回目の saveNow');
  const X2 = await getItem(page, K), M2 = await getItem(page, KM);
  ok(typeof X1 === 'string' && X1 !== '' && typeof M1 === 'string' && M1 !== '' && typeof X2 === 'string' && X2 !== '' && typeof M2 === 'string' && M2 !== '', 'SEED 前提: X1/M1/X2/M2 が空でない文字列');
  ok(X1 !== X2, 'SEED 前提: X1 !== X2');
  await page.evaluate(([ks, gs, x1, m1, x2, m2, k3, k3m, k2, k2m]) => {
    for (let i = 0; i < ks.length; i++) localStorage.removeItem(ks[i]);
    if (gs.indexOf(3) >= 0) { localStorage.setItem(k3, x1); localStorage.setItem(k3m, m1); }
    if (gs.indexOf(2) >= 0) { localStorage.setItem(k2, x2); localStorage.setItem(k2m, m2); }
  }, [[KB1, KB1M, KB2, KB2M, KB3, KB3M], gens, X1, M1, X2, M2, KB3, KB3M, KB2, KB2M]);
  eq(await state(page), ['rect', 'line@50'], 'SEED: state');
  eq(await getItem(page, K), X2, 'SEED: K');
  return { page, X1, M1, X2, M2 };
}
async function FAULT(page, cfg) {
  await need(page, 'storageAPI.conflict');
  return page.evaluate(cfg => {
    const a0 = window.__all8();
    const OG = Storage.prototype.getItem, OS = Storage.prototype.setItem, OR = Storage.prototype.removeItem;
    const removed = {}; const fired = [];
    const get = cfg.get || [], set = cfg.set || [];
    let ret;
    try {
      Storage.prototype.getItem = function (k) { if (get.indexOf(String(k)) >= 0) throw new Error('getItem failed'); return OG.call(this, k); };
      Storage.prototype.removeItem = function (k) { if (OG.call(this, k) !== null) removed[String(k)] = true; return OR.call(this, k); };
      Storage.prototype.setItem = function (k, v) {
        k = String(k);
        for (let i = 0; i < set.length; i++) {
          const r = set[i];
          if (r.keys && r.keys.indexOf(k) < 0) continue;
          if (r.afterRemove) { let any = false; for (let j = 0; j < r.afterRemove.length; j++) if (removed[r.afterRemove[j]]) any = true; if (!any) continue; }
          if (r.once && fired[i]) continue;
          fired[i] = true;
          throw new DOMException('fault', r.name);
        }
        return OS.call(this, k, v);
      };
      window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'l2', y: 80 }));
      ret = window.SimpleCAD.saveNow();
    } finally {
      Storage.prototype.getItem = OG; Storage.prototype.setItem = OS; Storage.prototype.removeItem = OR;
    }
    const a1 = window.__all8();
    return { a0, ret, a1, diag: window.SimpleCAD.supportDiagnostics().autosaveFailureLastName, conflict: window.SimpleCAD.storageAPI.conflict(), autosaveHidden: document.getElementById('autosaveNotice').hidden, sig: window.__sig(window.SimpleCAD.state.shapes) };
  }, cfg);
}
const QE = 'QuotaExceededError';
const SIG3 = ['rect', 'line@50', 'line@80'];

DS('DS-42', 'タブ/内容の比較は未知の項目も比べ読めない現在値は競合にする', async ({ newCtx, open }) => {
  const setSave = (page, v) => page.evaluate(v => { localStorage.setItem('simplecad.autosave.v1', v); return window.SimpleCAD.saveNow(); }, v);
  const base = async () => { const page = await freshPage(newCtx, open); await page.evaluate(() => { window.SimpleCAD.clearAll(); }); eq(await addSave(page, RECT_S), true, '準備の saveNow'); return { page, X: await getItem(page, K) }; };
  // (1) 未知のトップレベル項目
  { const { page, X } = await base();
    const o = JSON.parse(X); o.prototype = 'foreign annotation'; const Y = JSON.stringify(o);
    ok(Y.includes('"prototype":"foreign annotation"') && Y !== X, '(1) 前提: Y');
    eq(await setSave(page, Y), false, '(1) s1');
    eq(await getItem(page, K), Y, '(1) getItem(K)');
    await need(page, 'storageAPI.conflict');
    eq(await conflict(page), true, '(1) conflict()');
    await expectShown(page, '(1)'); }
  // (2) 図形の中の __proto__
  { const { page, X } = await base();
    const Y2 = X.replace('"shapes":[{', '"shapes":[{"__proto__":"foreign annotation",');
    ok(Y2 !== X && Object.prototype.hasOwnProperty.call(JSON.parse(Y2).shapes[0], '__proto__'), '(2) 前提: Y2');
    eq(await setSave(page, Y2), false, '(2) s2');
    eq(await getItem(page, K), Y2, '(2) getItem(K)');
    await need(page, 'storageAPI.conflict');
    eq(await conflict(page), true, '(2) conflict()');
    await expectShown(page, '(2)'); }
  // (3) JSON として読めない
  { const { page } = await base();
    eq(await setSave(page, '{"shapes":'), false, '(3) s3');
    eq(await getItem(page, K), '{"shapes":', '(3) getItem(K)');
    await need(page, 'storageAPI.conflict');
    eq(await conflict(page), true, '(3) conflict()');
    await expectShown(page, '(3)'); }
});

DS('DS-43', 'タブ/最新を読み込むが読めなかった時は元に戻すとやり直すの履歴も残す', async ({ ctx, newCtx, env }) => {
  const variant = async (c, removeKeys, label) => {
    const { B } = await conflictB(env, c);
    const u0 = await B.evaluate(() => { window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'b1', y: 50 })); window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'b2', y: 80 })); return window.SimpleCAD.undo(); });
    eq(u0, true, `${label} u0`);
    eq(await saveNow(B), false, `${label} sB`);
    const h0 = await stats(B);
    ok(h0.redo === 1 && h0.undo >= 1, `${label} 前提: h0.redo === 1 かつ h0.undo >= 1: ${J(h0)}`);
    eq(await state(B), ['rect', 'line@50'], `${label} 前提: state(B)`);
    await B.evaluate(([ks, setBad, k]) => { for (let i = 0; i < ks.length; i++) localStorage.removeItem(ks[i]); if (setBad) localStorage.setItem(k, '{"shapes":'); }, [removeKeys, label === '(2)', K]);
    B.dlg.mode = 'accept'; B.dlg.log = [];
    await clearToast(B);
    await B.click('#tabConflictLoad');
    await until(async () => (await toast(B)) !== '', `${label} B の toast`, 3000);
    await sleep(300);
    eq(B.dlg.log.length, 1, `${label} ダイアログ数`);
    eq(B.dlg.log[0].message, C_ADOPT, `${label} ダイアログの文言`);
    eq(await toast(B), '別のタブの内容を読み込めませんでした', `${label} TOAST`);
    eq(await state(B), ['rect', 'line@50'], `${label} g0`);
    const h1 = await stats(B);
    eq(h1.undo, h0.undo, `${label} h1.undo`);
    eq(h1.redo, h0.redo, `${label} h1.redo`);
    await expectShown(B, label);
    await need(B, 'storageAPI.conflict');
    eq(await conflict(B), true, `${label} conflict()`);
    eq(await B.evaluate(() => window.SimpleCAD.undo()), true, `${label} u1`);
    eq(await state(B), ['rect'], `${label} g1`);
    eq(await B.evaluate(() => window.SimpleCAD.redo()), true, `${label} r1`);
    eq(await state(B), ['rect', 'line@50'], `${label} g2`);
    eq(await B.evaluate(() => window.SimpleCAD.redo()), true, `${label} r2`);
    eq(await state(B), ['rect', 'line@50', 'line@80'], `${label} g3`);
  };
  await variant(ctx, [K, KM, KB1, KB1M, KB2, KB2M, KB3, KB3M], '(1)');
  await variant(await newCtx([]), [KB1, KB1M, KB2, KB2M, KB3, KB3M], '(2)');
});

DS('DS-44', '自動保存/読めないバックアップ世代は退かさず退避を打ち切る', async ({ newCtx, open }) => {
  const run = async (gens, getKey, label, with2) => {
    const { page, X1, M1, X2, M2 } = await seed(newCtx, open, gens);
    const f = await FAULT(page, { get: [getKey], set: [{ keys: [K], name: QE }] });
    ok(f.a0[6] === X1 && f.a0[7] === M1, `${label} 前提: a0 の KB3 / KB3M`);
    if (with2) ok(f.a0[4] === X2 && f.a0[5] === M2, `${label} 前提: a0 の KB2 / KB2M`);
    eq(f.ret, false, `${label} ret`);
    same8(f.a0, f.a1, `${label} a1`);
    eq(f.diag, QE, `${label} diag`);
    eq(f.conflict, false, `${label} conflict`);
    eq(f.autosaveHidden, false, `${label} autosaveHidden`);
    eq(f.sig, SIG3, `${label} sig`);
  };
  await run([3], KB3M, '(1)', false);
  await run([3], KB3, '(2)', false);
  await run([2, 3], KB2M, '(3)', true);
});

DS('DS-45', '自動保存/退かす前に書き戻せることを確かめ書き戻しは全世代を試す', async ({ newCtx, open }) => {
  // (1) 書けない世代は退かさない
  { const { page, X1, M1 } = await seed(newCtx, open, [3]);
    const f = await FAULT(page, { set: [{ keys: [K], once: true, name: QE }, { name: 'SecurityError' }] });
    ok(f.a0[6] === X1 && f.a0[7] === M1, '(1) 前提: a0 の KB3 / KB3M');
    eq(f.ret, false, '(1) ret');
    same8(f.a0, f.a1, '(1) a1');
    eq(f.diag, QE, '(1) diag');
    eq(f.conflict, false, '(1) conflict'); }
  // (2) 書き戻しは全世代を試す
  { const { page, X1, M1, X2, M2 } = await seed(newCtx, open, [2, 3]);
    const f = await FAULT(page, { set: [{ keys: [K], name: QE }, { keys: [KB2], afterRemove: [KB2], name: QE }] });
    eq(f.ret, false, '(2) ret');
    eq([f.a1[0], f.a1[1], f.a1[2], f.a1[3], f.a1[4], f.a1[5], f.a1[6], f.a1[7]], [X2, M2, null, null, null, null, X1, M1], '(2) a1 の K,KM,KB1,KB1M,KB2,KB2M,KB3,KB3M');
    eq(f.diag, QE, '(2) diag');
    eq(f.conflict, false, '(2) conflict'); }
  // (3) 消した後に全ての書き込みが拒否される(受け入れる限界)
  { const { page, X1, M1, X2, M2 } = await seed(newCtx, open, [3]);
    const f = await FAULT(page, { set: [{ afterRemove: [KB1, KB2, KB3], name: 'SecurityError' }, { keys: [K], name: QE }] });
    eq(f.ret, false, '(3) ret');
    ok(f.a1[0] === X2 && f.a1[1] === M2, '(3) a1 の K / KM');
    ok((f.a1[6] === X1 && f.a1[7] === M1) || (f.a1[6] === null && f.a1[7] === null), `(3) a1 の (KB3, KB3M) は (X1, M1) か (null, null): ${J([f.a1[6] === X1, f.a1[7] === M1])}`);
    ok(f.diag === QE || f.diag === 'SecurityError', `(3) diag: ${f.diag}`);
    eq(f.conflict, false, '(3) conflict');
    eq(f.autosaveHidden, false, '(3) autosaveHidden');
    eq(f.sig, SIG3, '(3) sig'); }
});

const dismissOnboard = page => page.evaluate(() => { if (window.SimpleCAD.onboardAPI.visible()) window.SimpleCAD.onboardAPI.dismiss(false); });
const release = async page => { await page.evaluate(() => window.__release()); await page.waitForFunction(() => !!window.SimpleCAD && document.getElementById('cv').style.cursor !== '', null, { timeout: 10000 }); };

DS('DS-46', 'タブ/起動前に届いた別タブの保存や起動前の保存で起動後の保存を止めない', async ({ ctx, newCtx, env }) => {
  // (1) 起動前の storage イベント
  const A = await env.open(ctx);
  await A.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(A, RECT_S), true, '(1) A の saveNow');
  const B = await env.openHeld(ctx);
  eq(await B.evaluate(() => window.SimpleCAD.state.shapes.length), 0, '(1) 前提: B の図形数');
  ok((await B.evaluate(() => window.__q.length)) >= 1, '(1) 前提: __q.length >= 1');
  eq(await B.evaluate(() => document.getElementById('cv').style.cursor), '', '(1) 前提: 保留中は style.cursor === \'\'');
  eq(await addSave(A, LINE_S('l1', 50)), true, '(1) A の 2 回目の saveNow');
  await B.waitForFunction(() => window.__ev >= 1, null, { timeout: 3000 });
  await sleep(300);
  await release(B);
  await until(async () => J(await state(B)) === J(['rect', 'line@50']), '(1) B が起動して最新を読む', 3000);
  await dismissOnboard(B);
  await sleep(300);
  eq(await state(B), ['rect', 'line@50'], '(1) state(B)');
  await need(B, 'storageAPI.conflict');
  eq(await conflict(B), false, '(1) c1');
  await expectHidden(B, '(1) NOTICE');
  eq(await addSave(B, LINE_S('b1', 80)), true, '(1) sB');
  eq(await stored(B), ['rect', 'line@50', 'line@80'], '(1) stored(B)');
  // (2) 通常の検出が残る
  await waitShown(A, 3000);
  eq(await conflict(A), true, '(2) cA');
  // (3) 起動後の別タブの書き込みは止める
  const r3 = await B.evaluate(() => {
    const y = window.__foreign(localStorage.getItem('simplecad.autosave.v1'), 'f1', 20);
    localStorage.setItem('simplecad.autosave.v1', y);
    window.dispatchEvent(new StorageEvent('storage', { key: 'simplecad.autosave.v1', oldValue: null, newValue: y, storageArea: localStorage, url: location.href }));
    const c3 = window.SimpleCAD.storageAPI.conflict();
    window.SimpleCAD.addShape(window.__mk({ k: 'line', id: 'b2', y: 90 }));
    const s3 = window.SimpleCAD.saveNow();
    return { y, c3, s3, k3: localStorage.getItem('simplecad.autosave.v1') };
  });
  eq(r3.c3, true, '(3) c3');
  eq(r3.s3, false, '(3) s3');
  ok(r3.k3 === r3.y, '(3) k3 === Y');
  await expectShown(B, '(3) NOTICE(B)');
  // (4) 起動前の saveNow
  const c4 = await newCtx([]);
  const A4 = await env.open(c4);
  await A4.evaluate(() => { window.SimpleCAD.clearAll(); });
  eq(await addSave(A4, RECT_S), true, '(4) A の saveNow');
  const X = await getItem(A4, K);
  const B4 = await env.openHeld(c4);
  const r0 = await B4.evaluate(() => ({ s0: window.SimpleCAD.saveNow(), k0: localStorage.getItem('simplecad.autosave.v1') }));
  eq(r0.s0, false, '(4) s0');
  ok(r0.k0 === X, '(4) k0 === X');
  await release(B4);
  await until(async () => J(await state(B4)) === J(['rect']), '(4) B が起動する', 3000);
  await dismissOnboard(B4);
  await sleep(300);
  eq(await conflict(B4), false, '(4) c4');
  await expectHidden(B4, '(4) NOTICE');
  eq(await B4.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }), false, '(4) p4');
  eq(await addSave(B4, LINE_S('b1', 80)), true, '(4) s4');
  eq(await stored(B4), ['rect', 'line@80'], '(4) stored(B)');
});

DS('DS-47', 'タブ/最新を読み込むが読めなかった時は保存データを変えない', async ({ newCtx, open }) => {
  const run = async (page, label, wantState) => {
    const a0 = await all8(page);
    const c0 = await getItem(page, 'simplecad.autosave.corrupt.v1');
    eq(c0, null, `${label} 前提: c0`);
    page.dlg.mode = 'accept'; page.dlg.log = [];
    await clearToast(page);
    await page.click('#tabConflictLoad');
    await until(async () => (await toast(page)) !== '', `${label} toast`, 3000);
    await sleep(300);
    eq(page.dlg.log.length, 1, `${label} ダイアログ数`);
    eq(page.dlg.log[0].message, C_ADOPT, `${label} ダイアログの文言`);
    eq(await toast(page), '別のタブの内容を読み込めませんでした', `${label} TOAST`);
    eq(await state(page), wantState, `${label} state`);
    await expectShown(page, label);
    await need(page, 'storageAPI.conflict');
    eq(await conflict(page), true, `${label} conflict()`);
    same8(a0, await all8(page), `${label} a1`);
    eq(await getItem(page, 'simplecad.autosave.corrupt.v1'), null, `${label} c1`);
  };
  // (1) 版が違う現在値
  { const page = await freshPage(newCtx, open);
    await page.evaluate(() => { window.SimpleCAD.clearAll(); });
    eq(await addSave(page, RECT_S), true, '(1) 準備の saveNow');
    const Y = await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('simplecad.autosave.v1')); if (o.version !== 1) return null; o.version = 2; const y = JSON.stringify(o); localStorage.setItem('simplecad.autosave.v1', y); return y; });
    ok(Y !== null, '(1) 前提: o.version === 1');
    eq(await addSave(page, LINE_S('l1', 50)), false, '(1) s1(前提)');
    ok((await getItem(page, K)) === Y, '(1) 前提: a0[0] === Y');
    await run(page, '(1)', ['rect', 'line@50']); }
  // (2) 壊れた現在値と読めるバックアップ
  { const page = await freshPage(newCtx, open);
    await page.evaluate(() => { window.SimpleCAD.clearAll(); });
    eq(await addSave(page, RECT_S), true, '(2) 1 回目');
    eq(await addSave(page, LINE_S('l1', 50)), true, '(2) 2 回目');
    eq(await stored(page, KB1), ['rect'], '(2) 前提: stored(KB1)');
    await page.evaluate(() => localStorage.setItem('simplecad.autosave.v1', '{"shapes":'));
    eq(await addSave(page, LINE_S('l2', 80)), false, '(2) s2(前提)');
    ok((await getItem(page, K)) === '{"shapes":', '(2) 前提: a0[0]');
    await run(page, '(2)', ['rect', 'line@50', 'line@80']);
    eq(await page.evaluate(() => window.SimpleCAD.undo()), true, '(2) u1');
    eq(await state(page), ['rect', 'line@50'], '(2) g1'); }
});

// ---------- 配信と実行 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new globalThis.URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = normalize(join(ROOT, p));
    if (f !== ROOT && !f.startsWith(ROOT + sep)) { res.writeHead(403); res.end(); return; }
    const body = await readFile(f);
    res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
URL_ROOT = `http://127.0.0.1:${server.address().port}`;

const withTimeout = (p, ms, id) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${id}: タイムアウト ${ms}ms`)), ms))]);
const engine = { chromium, firefox, webkit }[BROWSER];
if (!engine) { console.error('DS_BROWSER は chromium / firefox / webkit のいずれか'); process.exit(2); }
const browser = await engine.launch();
let pass = 0, fail = 0;
for (const c of checks) {
  if (ONLY.size && !ONLY.has(c.id)) continue;
  const title = `${c.id} ${c.name}`;
  const ctxs = [];
  const errors = [];
  try {
    const newCtx = async (inits = []) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block', acceptDownloads: true });
      await ctx.addInitScript(BASE_INIT);
      for (const s of inits) await ctx.addInitScript(s);
      ctxs.push(ctx);
      return ctx;
    };
    const open = ctx => openPage(ctx, errors);
    const env = { open, openHeld: ctx => openPage(ctx, errors, true) };
    const ctx = await newCtx([]);
    await withTimeout(c.fn({ ctx, newCtx, open, env }), 180000, c.id);
    if (errors.length) throw new Error('pageerror: ' + errors[0]);
    pass++; console.log(`✅ ${title}`);
  } catch (e) {
    fail++; console.log(`❌ ${title} — ${String(e && e.message || e).split('\n')[0].slice(0, 400)}`);
  } finally {
    for (const x of ctxs) await x.close().catch(() => {});
  }
}
await browser.close();
server.close();
console.log(`\n合計: ${pass} passed, ${fail} failed (全 ${ONLY.size ? pass + fail : checks.length} 件)`);
console.log(`=== ${[fail ? `${fail} failed` : '', pass ? `${pass} passed` : ''].filter(Boolean).join(', ') || 'no tests ran'} in ${process.uptime().toFixed(2)}s ===`);
process.exit(fail === 0 ? 0 : 1);
