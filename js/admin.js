// 後台：編輯 poster.config.json 與素材，預覽，匯出更新包
import { normalizeConfig, DISTRACTION_IDS } from './config.js';
import { listVoices, say, stopSpeech, unlockAudio } from './speech.js';
import qrcode from '../vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};

const LINE_INFO = {
  intro: '出場打招呼', distracted: '被干擾的瞬間', back: '回來找位置', highlight: '高光出現（那是我剛剛讀到的地方欸）', readAll: '開始唸整張海報前', end: '唸完結尾'
};
const DIST_INFO = {
  phone: '📱 手機響', bird: '🐦 小鳥飛過', plane: '✈️ 紙飛機打到頭', cat: '🐈 貓咪跑過', call: '🗣️ 有人在叫', alarm: '⏰ 鬧鐘響', rain: '🌧️ 突然下雨', butterfly: '🦋 蝴蝶繞圈', ball: '⚽ 足球滾來', notify: '💬 跳出通知'
};
const BUILTIN = { cat: ['🐱', '貓咪'], dragon: ['🐲', '小龍'], curly: ['🧑🏾', '捲髮男孩'], cow: ['🐮', '牛'], me: ['🙂', '寫實大頭（用照片，只有頭）'], meq: ['👱', 'Q 版金髮大頭（只有頭）'], meprop: ['🚁', '螺旋槳帽蛋頭（照片＋手腳，會飛）'], mate: ['🧑', '組員蛋頭（照片＋手腳）'], meclose: ['🥚', '近拍蛋頭（本人近拍照＋手腳）'] };

let C = null;                          // 目前的設定
const assets = new Map();              // 路徑 → Blob（這次新上傳、還沒放上網站的檔案）
const urls = new Map();                // 路徑 → objectURL
let selRegion = null;

/* ─────────── 存檔：設定放 localStorage，素材放 IndexedDB ─────────── */
const DB = {
  db: null,
  open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('arposter-admin', 1); r.onupgradeneeded = () => r.result.createObjectStore('assets'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('assets', mode); const s = t.objectStore('assets'); const out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); },
  put(k, v) { return this.tx('readwrite', (s) => s.put(v, k)); },
  del(k) { return this.tx('readwrite', (s) => s.delete(k)); },
  clear() { return this.tx('readwrite', (s) => s.clear()); },
  async all() { const db = await this.open(); return new Promise((res) => { const out = new Map(); const t = db.transaction('assets'); const c = t.objectStore('assets').openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out.set(cur.key, cur.value); cur.continue(); } else res(out); }; c.onerror = () => res(out); }); }
};
let saveTimer = 0;
function changed() {
  $('saveState').textContent = '草稿已自動儲存在這台電腦（記得下載更新包）';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem('arposter.draft', JSON.stringify(C)); } catch (_) {} }, 300);
}
function toast(s, ms = 2600) { const t = $('toast'); t.textContent = s; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms); }

function setAsset(path, blob) {
  assets.set(path, blob);
  if (urls.has(path)) URL.revokeObjectURL(urls.get(path));
  urls.set(path, URL.createObjectURL(blob));
  DB.put(path, blob).catch(() => {});
}
function dropAsset(path) {
  if (!path || !assets.has(path)) return;
  assets.delete(path); if (urls.has(path)) { URL.revokeObjectURL(urls.get(path)); urls.delete(path); }
  DB.del(path).catch(() => {});
}
const srcOf = (path) => (path && urls.get(path)) || path || '';
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');
const extOf = (name, fallback) => { const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : fallback; };

/* ─────────── 載入 ─────────── */
async function loadFromSite() {
  const res = await fetch('poster.config.json', { cache: 'no-cache' });
  return res.json();
}
async function init() {
  let cfg = null, fromDraft = false;
  const site = await loadFromSite();
  try { const d = localStorage.getItem('arposter.draft'); if (d) { cfg = JSON.parse(d); fromDraft = true; } } catch (_) {}
  // 網站上的設定比草稿新（例如直接在 GitHub 改過），就捨棄舊草稿
  if (fromDraft && (+cfg.version || 0) < (+site.version || 0)) {
    cfg = null; fromDraft = false;
    try { localStorage.removeItem('arposter.draft'); } catch (_) {}
    await DB.clear().catch(() => {});
    setTimeout(() => toast('網站上的設定比較新，已改用網站版本'), 500);
  }
  if (!cfg) cfg = site;
  if (fromDraft) {
    const stored = await DB.all().catch(() => new Map());
    for (const [k, v] of stored) { assets.set(k, v); urls.set(k, URL.createObjectURL(v)); }
    $('saveState').textContent = '已載入這台電腦上的草稿';
  }
  setConfig(cfg);
  $('pv').src = 'index.html?preview=1&lang=' + encodeURIComponent(C.languages[0].code);
  $('pv').addEventListener('load', () => setTimeout(pushPreview, 300));
}
function setConfig(cfg) {
  C = cfg;
  C.lines = C.lines || {}; C.lineAudio = C.lineAudio || {}; C.regions = C.regions || []; C.characters = C.characters || [];
  C.reading = Object.assign({ minSec: 5, maxSec: 10, stayBeforeReadSec: 3, secPerRegion: [2.5, 4] }, C.reading || {});
  C.title = C.title || {};
  if (!C.distractions) C.distractions = DISTRACTION_IDS.slice();
  C.characters = C.characters.filter((c) => c.type === 'gltf' || BUILTIN[c.style]);
  for (const id of Object.keys(BUILTIN)) if (!C.characters.find((c) => c.id === id)) C.characters.push({ id, type: 'builtin', style: id, enabled: false });
  C.readAllFrom = C.readAllFrom || 'resume';
  C.highlight = Object.assign({ radius: 0.07, coarseRadius: 0.14 }, C.highlight || {});
  selRegion = null;
  renderAll();
}
function renderAll() { renderPoster(); renderRegions(); renderLines(); renderVoices(); renderChars(); renderDist(); renderTiming(); renderPreviewBar(); renderQrLangs(); }

/* ─────────── 分頁 ─────────── */
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
  if (b.dataset.tab === 'regions') drawRegions();
});

/* ─────────── 海報 ─────────── */
function renderPoster() {
  $('posterThumb').src = srcOf(C.poster.image);
  $('posterPath').textContent = C.poster.image + (assets.has(C.poster.image) ? '（新上傳）' : '');
  $('posterAspect').textContent = (+C.poster.aspect).toFixed(4);
  $('targetPath').textContent = C.poster.target ? C.poster.target + (assets.has(C.poster.target) ? '（新產生）' : '') : '（尚未產生，只能用「我對準了」模式）';
  const box = $('titleInputs'); box.innerHTML = '';
  for (const L of C.languages) {
    box.append(el('label', {}, L.label, el('input', { type: 'text', value: C.title[L.code] || '', oninput: (e) => { C.title[L.code] = e.target.value; changed(); } })));
  }
}
function loadImage(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
/** 縮小圖片：太大的圖辨識檔會很慢，手機也吃不消 */
async function shrink(img, maxSide, type = 'image/jpeg', q = 0.9) {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((res) => cv.toBlob(res, type, q));
}
$('posterFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const raw = URL.createObjectURL(f);
  try {
    const img = await loadImage(raw);
    const blob = await shrink(img, 2000);
    const old = C.poster.image;
    const path = 'assets/poster-' + Date.now().toString(36) + '.jpg';
    setAsset(path, blob); if (old !== path) dropAsset(old);
    C.poster.image = path;
    C.poster.aspect = +(img.naturalHeight / img.naturalWidth).toFixed(4);
    dropAsset(C.poster.target); C.poster.target = '';
    changed(); renderPoster(); drawRegions();
    toast('海報已更新，接著請按「產生辨識檔」');
  } catch (err) { toast('圖片讀不到：' + err); }
  URL.revokeObjectURL(raw);
});
$('compileBtn').addEventListener('click', async () => {
  const btn = $('compileBtn'); btn.disabled = true;
  $('compileProg').hidden = false; const bar = $('compileProg').firstElementChild; bar.style.width = '0%';
  $('compileState').textContent = '準備中…（約 20～60 秒，請不要關閉頁面）';
  try {
    const { Compiler } = await import('../vendor/mindar/mindar-image.prod.js');
    const img = await loadImage(srcOf(C.poster.image));
    const small = await loadImage(URL.createObjectURL(await shrink(img, 1200)));
    const comp = new Compiler();
    await comp.compileImageTargets([small], (p) => { bar.style.width = p.toFixed(0) + '%'; $('compileState').textContent = '產生中… ' + p.toFixed(0) + '%'; });
    const buf = await comp.exportData();
    const path = 'assets/targets-' + Date.now().toString(36) + '.mind';
    dropAsset(C.poster.target);
    setAsset(path, new Blob([buf], { type: 'application/octet-stream' }));
    C.poster.target = path; changed(); renderPoster();
    $('compileState').textContent = '完成 ✔';
  } catch (err) {
    console.error(err); $('compileState').textContent = '失敗：' + (err.message || err);
  }
  btn.disabled = false;
});

/* ─────────── 分段 ─────────── */
function renderRegions() {
  $('regionImg').src = srcOf(C.poster.image);
  const list = $('regionList'); list.innerHTML = '';
  C.regions.forEach((r, i) => {
    const first = Object.values(r.text || {}).find(Boolean) || '（還沒有文字）';
    list.append(el('li', { class: r === selRegion ? 'sel' : '', onclick: () => { selRegion = r; renderRegions(); } },
      el('span', { class: 'n' }, String(i + 1)), el('b', {}, r.id), el('span', { class: 't' }, first),
      el('button', { class: 'btn tiny', title: '往前', onclick: (e) => { e.stopPropagation(); move(i, -1); } }, '↑'),
      el('button', { class: 'btn tiny', title: '往後', onclick: (e) => { e.stopPropagation(); move(i, 1); } }, '↓'),
      el('button', { class: 'btn tiny danger', title: '刪除', onclick: (e) => { e.stopPropagation(); if (confirm('刪除分段 ' + r.id + '？')) { C.regions.splice(i, 1); Object.values(r.audio || {}).forEach(dropAsset); if (selRegion === r) selRegion = null; changed(); renderRegions(); } } }, '🗑')));
  });
  if (!C.regions.length) list.append(el('li', { class: 'muted' }, '在海報上拖曳畫出第一段'));
  renderRegionEditor();
  drawRegions();
}
function move(i, d) { const j = i + d; if (j < 0 || j >= C.regions.length) return; const a = C.regions; [a[i], a[j]] = [a[j], a[i]]; changed(); renderRegions(); }
function drawRegions() {
  const cv = $('regionCanvas');
  cv.querySelectorAll('.rg').forEach((n) => n.remove());
  C.regions.forEach((r, i) => {
    const d = el('div', { class: 'rg' + (r === selRegion ? ' sel' : '') }, el('b', {}, String(i + 1)), el('i', { class: 'h' }));
    Object.assign(d.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
    d._r = r; cv.append(d);
  });
}
(function regionMouse() {
  const cv = $('regionCanvas');
  let drag = null;
  const pt = (e) => { const b = cv.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }; };
  cv.addEventListener('pointerdown', (e) => {
    const p = pt(e); cv.setPointerCapture(e.pointerId);
    const rg = e.target.closest('.rg');
    if (rg) {
      selRegion = rg._r;
      drag = { mode: e.target.classList.contains('h') ? 'size' : 'move', r: rg._r, p0: p, o: { ...rg._r } };
      renderRegions();
    } else {
      const r = { id: nextId(), x: p.x, y: p.y, w: 0, h: 0, text: {}, audio: {} };
      drag = { mode: 'new', r, p0: p };
    }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = pt(e), r = drag.r;
    if (drag.mode === 'new') {
      r.x = Math.min(p.x, drag.p0.x); r.y = Math.min(p.y, drag.p0.y); r.w = Math.abs(p.x - drag.p0.x); r.h = Math.abs(p.y - drag.p0.y);
      if (!C.regions.includes(r) && r.w > 0.02 && r.h > 0.01) { C.regions.push(r); selRegion = r; }
    } else if (drag.mode === 'move') {
      r.x = Math.min(1 - r.w, Math.max(0, drag.o.x + p.x - drag.p0.x)); r.y = Math.min(1 - r.h, Math.max(0, drag.o.y + p.y - drag.p0.y));
    } else {
      r.w = Math.max(0.03, Math.min(1 - r.x, drag.o.w + p.x - drag.p0.x)); r.h = Math.max(0.015, Math.min(1 - r.y, drag.o.h + p.y - drag.p0.y));
    }
    drawRegions();
  });
  const end = () => {
    if (!drag) return;
    const r = drag.r;['x', 'y', 'w', 'h'].forEach((k) => { r[k] = +r[k].toFixed(4); });
    drag = null; changed(); renderRegions();
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
})();
function nextId() { let n = C.regions.length + 1; while (C.regions.some((r) => r.id === 's' + n)) n++; return 's' + n; }

function audioCtl(getPath, setPath, makeName, test) {
  const wrap = el('span', { class: 'audio-ctl' });
  const draw = () => {
    wrap.innerHTML = '';
    const p = getPath();
    if (p) wrap.append(el('span', { class: 'has', title: p }, '🎙 有錄音'), el('button', { class: 'btn tiny', onclick: () => { const a = new Audio(srcOf(p)); a.play(); } }, '▶'), el('button', { class: 'btn tiny danger', onclick: () => { dropAsset(p); setPath(''); changed(); draw(); } }, '✕'));
    const inp = el('input', { type: 'file', accept: 'audio/*', hidden: true, onchange: (e) => {
      const f = e.target.files[0]; if (!f) return;
      const path = 'assets/audio/' + safe(makeName()) + '-' + Date.now().toString(36) + '.' + extOf(f.name, 'mp3');
      dropAsset(getPath()); setAsset(path, f); setPath(path); changed(); draw();
    } });
    wrap.append(el('label', { class: 'btn tiny' }, p ? '換錄音' : '上傳錄音', inp));
    if (test) wrap.append(el('button', { class: 'btn tiny', title: '試聽（有錄音放錄音，沒有就用語音合成）', onclick: test }, '🔊'));
  };
  draw(); return wrap;
}
function renderRegionEditor() {
  const box = $('regionEditor');
  const r = selRegion;
  if (!r) { box.hidden = true; return; }
  box.hidden = false; box.innerHTML = '';
  r.text = r.text || {}; r.audio = r.audio || {};
  const num = (k, label) => el('label', {}, label + ' ', el('input', { type: 'number', step: '0.001', min: 0, max: 1, value: r[k], onchange: (e) => { r[k] = Math.max(0, Math.min(1, +e.target.value || 0)); changed(); drawRegions(); } }));
  box.append(el('div', { class: 'row' },
    el('label', {}, '代號 ', el('input', { type: 'text', value: r.id, size: 8, onchange: (e) => { const v = safe(e.target.value.trim()) || r.id; if (!C.regions.some((x) => x !== r && x.id === v)) r.id = v; changed(); renderRegions(); } })),
    num('x', 'x'), num('y', 'y'), num('w', '寬'), num('h', '高')));
  for (const L of C.languages) {
    const ta = el('textarea', { placeholder: L.label + ' 的內容（小人會念這段）', oninput: (e) => { r.text[L.code] = e.target.value; changed(); } });
    ta.value = r.text[L.code] || '';
    box.append(el('div', { class: 'lang-block' },
      el('div', {}, el('b', {}, L.label), audioCtl(() => r.audio[L.code], (p) => { if (p) r.audio[L.code] = p; else delete r.audio[L.code]; }, () => r.id + '_' + L.code,
        () => { unlockAudio(); say(r.text[L.code] || '', { tts: L.tts, audio: srcOf(r.audio[L.code]) }); })),
      ta));
  }
}

/* ─────────── 台詞 ─────────── */
function renderLines() {
  const box = $('linesBox'); box.innerHTML = '';
  for (const key of Object.keys(LINE_INFO)) {
    C.lines[key] = C.lines[key] || {}; C.lineAudio[key] = C.lineAudio[key] || {};
    const card = el('div', { class: 'line-card' }, el('h4', {}, LINE_INFO[key], el('span', { class: 'muted small' }, '  (' + key + ')')));
    for (const L of C.languages) {
      card.append(el('div', { class: 'lrow' }, el('span', {}, L.label),
        el('input', { type: 'text', value: C.lines[key][L.code] || '', oninput: (e) => { C.lines[key][L.code] = e.target.value; changed(); } }),
        audioCtl(() => C.lineAudio[key][L.code], (p) => { if (p) C.lineAudio[key][L.code] = p; else delete C.lineAudio[key][L.code]; }, () => key + '_' + L.code,
          () => { unlockAudio(); say(C.lines[key][L.code] || '', { tts: L.tts, audio: srcOf(C.lineAudio[key][L.code]) }); })));
    }
    box.append(card);
  }
}

/* ─────────── 聲音 ─────────── */
function renderVoices() {
  const box = $('voiceBox'); box.innerHTML = '';
  const voices = listVoices();
  for (const L of C.languages) {
    L.tts = Object.assign({ lang: L.code, voice: '', rate: 1, pitch: 1 }, L.tts || {});
    const base = L.tts.lang.toLowerCase().split('-')[0];
    const sel = el('select', { onchange: (e) => { L.tts.voice = e.target.value; changed(); } }, el('option', { value: '' }, '（自動挑同語言的聲音）'));
    const mine = voices.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(base));
    for (const v of mine) sel.append(el('option', { value: v.name }, v.name + '（' + v.lang + '）'));
    if (L.tts.voice && !mine.some((v) => v.name === L.tts.voice)) sel.append(el('option', { value: L.tts.voice }, L.tts.voice + '（這台電腦沒有）'));
    sel.value = L.tts.voice;
    const slider = (k, min, max) => { const out = el('span', { class: 'mono small' }, String(L.tts[k])); return el('span', { class: 'row', style: 'margin:0' }, el('input', { type: 'range', min, max, step: 0.05, value: L.tts[k], oninput: (e) => { L.tts[k] = +e.target.value; out.textContent = e.target.value; changed(); } }), out); };
    box.append(el('div', { class: 'voice-card' },
      el('b', {}, '名稱'), el('input', { type: 'text', value: L.label, oninput: (e) => { L.label = e.target.value; changed(); } }),
      el('span', {}, '語言代碼'), el('span', { class: 'mono' }, L.code + ' → 語音 ' + L.tts.lang),
      el('span', {}, '聲音'), sel,
      el('span', {}, '速度'), slider('rate', 0.5, 1.6),
      el('span', {}, '音高'), slider('pitch', 0.5, 1.8),
      el('span', {}, ''), el('span', {}, el('button', { class: 'btn', onclick: () => { unlockAudio(); say((C.lines.highlight || {})[L.code] || L.label, { tts: L.tts }); } }, '🔊 試聽'), ' ',
        mine.length ? '' : el('span', { class: 'muted small' }, '這台電腦沒有這個語言的聲音，手機上通常會有'))));
  }
  if (!voices.length) box.prepend(el('p', { class: 'muted' }, '聲音清單載入中…'));
}
if (typeof speechSynthesis !== 'undefined') speechSynthesis.addEventListener('voiceschanged', () => C && renderVoices());

/* ─────────── 小人 ─────────── */
function renderChars() {
  const box = $('charBox'); box.innerHTML = '';
  for (const ch of C.characters) {
    const isB = ch.type !== 'gltf';
    const [emoji, name] = isB ? (BUILTIN[ch.style] || ['🧍', ch.style]) : ['📦', ch.name || ch.id];
    const card = el('div', { class: 'char-card' },
      el('span', { class: 'emoji' }, emoji),
      el('div', {}, el('b', {}, name), el('div', { class: 'muted small' }, isB ? '內建造型' : ch.url)),
      el('div', { class: 'row', style: 'margin:0' },
        el('label', {}, el('input', { type: 'checkbox', checked: ch.enabled !== false, onchange: (e) => { ch.enabled = e.target.checked; changed(); } }), ' 啟用'),
        el('button', { class: 'btn tiny', onclick: () => pushPreview({ characters: [Object.assign({}, ch, { enabled: true })] }) }, '預覽'),
        isB ? null : el('button', { class: 'btn tiny danger', onclick: () => { if (!confirm('移除這個模型？')) return; dropAsset(ch.url); C.characters.splice(C.characters.indexOf(ch), 1); changed(); renderChars(); } }, '🗑')));
    if (!isB) {
      const more = el('div', { class: 'more' });
      const field = (label, k, type = 'number', step = '0.1') => el('label', {}, label, el('input', { type, step, value: ch[k] ?? '', onchange: (e) => { ch[k] = type === 'number' ? +e.target.value : e.target.value; changed(); } }));
      more.append(field('大小倍率', 'scale'), field('轉向（弧度，正面不對時用 3.14）', 'rotationY'));
      const anims = ch._anims || [];
      const bones = ch._bones || [];
      more.append(el('label', {}, '頭部（骨頭或物件，會轉頭看海報）', selectOf(bones, ch.headBone || '', (v) => { ch.headBone = v; changed(); })));
      ch.clips = ch.clips || {};
      for (const [k, label] of Object.entries({ idle: '待機', walk: '走路', talk: '說話', wave: '揮手', point: '指', hop: '跳' })) {
        more.append(el('label', {}, '動作：' + label, selectOf(anims, ch.clips[k] || '', (v) => { if (v) ch.clips[k] = v; else delete ch.clips[k]; changed(); })));
      }
      if (!anims.length) more.append(el('p', { class: 'muted small' }, '（重新整理後要看動作清單，請按「讀取動作清單」）'), el('button', { class: 'btn tiny', onclick: () => inspectGlb(ch).then(renderChars) }, '讀取動作清單'));
      card.append(more);
    }
    box.append(card);
  }
}
function selectOf(options, value, onchange) {
  const s = el('select', { onchange: (e) => onchange(e.target.value) }, el('option', { value: '' }, '（不設定）'));
  const all = options.includes(value) || !value ? options : options.concat([value]);
  for (const o of all) s.append(el('option', { value: o }, o));
  s.value = value; return s;
}
async function inspectGlb(ch) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const g = await new GLTFLoader().loadAsync(srcOf(ch.url));
  Object.defineProperty(ch, '_anims', { value: g.animations.map((a) => a.name), enumerable: false, configurable: true });
  const bones = [], others = []; g.scene.traverse((o) => { if (o.name) (o.isBone ? bones : others).push(o.name); });
  bones.push(...others.filter((n) => !bones.includes(n)));
  Object.defineProperty(ch, '_bones', { value: bones, enumerable: false, configurable: true });
  return g;
}
$('glbFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const id = 'model-' + Date.now().toString(36);
  const path = 'assets/models/' + safe(f.name.replace(/\.[^.]+$/, '')) + '-' + Date.now().toString(36) + '.' + extOf(f.name, 'glb');
  setAsset(path, f);
  const ch = { id, type: 'gltf', name: f.name, url: path, scale: 1, rotationY: 0, clips: {}, enabled: true };
  try {
    await inspectGlb(ch);
    // 自動猜動作名稱
    const guess = { idle: /idle|stand|breath/i, walk: /walk|run/i, talk: /talk|speak/i, wave: /wave|hello|greet/i, point: /point/i, hop: /jump|hop/i };
    for (const [k, re] of Object.entries(guess)) { const n = ch._anims.find((a) => re.test(a)); if (n) ch.clips[k] = n; }
    ch.headBone = ch._bones.find((b) => /head$/i.test(b)) || ch._bones.find((b) => /head/i.test(b)) || '';
    C.characters.push(ch); changed(); renderChars();
    toast('模型已加入：找到 ' + ch._anims.length + ' 個動作');
  } catch (err) { dropAsset(path); toast('模型讀不到：' + (err.message || err)); }
});

/* ─────────── 干擾 ─────────── */
function renderDist() {
  const box = $('distBox'); box.innerHTML = '';
  for (const id of DISTRACTION_IDS) {
    box.append(el('div', {},
      el('label', {}, el('input', { type: 'checkbox', checked: C.distractions.includes(id), onchange: (e) => { C.distractions = DISTRACTION_IDS.filter((d) => d === id ? e.target.checked : C.distractions.includes(d)); changed(); } }), ' ', DIST_INFO[id]),
      el('button', { class: 'btn tiny', onclick: () => pushPreview({ distractions: [id] }) }, '預覽')));
  }
}

/* ─────────── 時間 ─────────── */
function renderTiming() {
  const box = $('timingBox'); box.innerHTML = '';
  const R = C.reading;
  const n = (obj, k, step = 0.5, min = 0) => el('input', { type: 'number', step, min, value: obj[k], onchange: (e) => { obj[k] = +e.target.value; changed(); } });
  const sec = el('span', {}, el('input', { type: 'number', step: 0.5, min: 0.5, value: R.secPerRegion[0], onchange: (e) => { R.secPerRegion[0] = +e.target.value; changed(); } }), ' ～ ',
    el('input', { type: 'number', step: 0.5, min: 0.5, value: R.secPerRegion[1], onchange: (e) => { R.secPerRegion[1] = +e.target.value; changed(); } }), ' 秒');
  const mode = el('select', { onchange: (e) => { C.highlightMode = e.target.value; changed(); } },
    el('option', { value: 'auto' }, '自動：有貼在海報上用精準，對準模式用大略'), el('option', { value: 'precise' }, '一律精準（小圓圈在被打斷的位置）'), el('option', { value: 'coarse' }, '一律大略（大圓圈在上／中／下一帶）'));
  mode.value = C.highlightMode || 'auto';
  const pct = (k) => el('input', { type: 'number', step: 1, min: 2, max: 40, value: Math.round(C.highlight[k] * 100), onchange: (e) => { C.highlight[k] = Math.max(0.02, Math.min(0.4, +e.target.value / 100)); changed(); } });
  const from = el('select', { onchange: (e) => { C.readAllFrom = e.target.value; changed(); } }, el('option', { value: 'resume' }, '從被打斷的那一段接著唸'), el('option', { value: 'start' }, '從第一段開始唸'));
  from.value = C.readAllFrom || 'resume';
  box.append(
    el('label', {}, '讀多久才被打斷'), el('span', {}, n(R, 'minSec'), ' ～ ', n(R, 'maxSec'), ' 秒（每次隨機）'),
    el('label', {}, '每一段看多久'), sec,
    el('label', {}, '高光後還在原地多久才開始唸'), el('span', {}, n(R, 'stayBeforeReadSec'), ' 秒'),
    el('div', { class: 'hint' }, '這段時間內使用者把手機移開（海報離開鏡頭），就不會開始唸，避免只是想看一下動畫的人被拖住。'),
    el('label', {}, '高光方式'), mode,
    el('label', {}, '高光圓的半徑'), el('span', {}, '精準 ', pct('radius'), '　大略 ', pct('coarseRadius'), ' （海報寬度的 %）'),
    el('div', { class: 'hint' }, 'A3 海報寬 29.7 公分：7% ≈ 2 公分，14% ≈ 4.2 公分。'),
    el('label', {}, '大略高光切幾條'), el('span', {}, n(C, 'coarseRows', 1, 2), ' 條（2～6）'),
    el('label', {}, '把海報唸完時'), from);
}

/* ─────────── 預覽 ─────────── */
function renderPreviewBar() {
  const s = $('pvLang'), old = s.value; s.innerHTML = '';
  for (const L of C.languages) s.append(el('option', { value: L.code }, L.label));
  s.value = old || C.languages[0].code;
}
/** 把設定裡的素材路徑換成這台電腦上的暫存網址，送進預覽框 */
function resolveForPreview(o) {
  if (typeof o === 'string') return srcOf(o);
  if (Array.isArray(o)) return o.map(resolveForPreview);
  if (o && typeof o === 'object') { const r = {}; for (const [k, v] of Object.entries(o)) r[k] = resolveForPreview(v); return r; }
  return o;
}
function pushPreview(override = {}) {
  const cfg = resolveForPreview(JSON.parse(JSON.stringify(Object.assign({}, C, override))));
  const w = $('pv').contentWindow; if (!w) return;
  w.postMessage({ type: 'arposter:config', config: cfg, lang: $('pvLang').value, coarse: $('pvMode').value === 'coarse' }, '*');
}
$('pvBtn').addEventListener('click', () => { stopSpeech(); pushPreview(); });
addEventListener('message', (e) => { if (e.data && e.data.type === 'arposter:phase') $('pvPhase').textContent = '目前：' + e.data.phase; });

/* ─────────── QR code ─────────── */
function renderQrLangs() {
  const s = $('qrLang'); s.length = 1;
  for (const L of C.languages) s.append(el('option', { value: L.code }, '固定 ' + L.label));
  if (!$('qrUrl').value) $('qrUrl').value = location.href.replace(/admin\.html.*$/, '');
}
$('qrBtn').addEventListener('click', () => {
  let url = $('qrUrl').value.trim(); if (!url) return;
  if ($('qrLang').value) url += (url.includes('?') ? '&' : '?') + 'lang=' + $('qrLang').value;
  const q = qrcode(0, 'M'); q.addData(url); q.make();
  const n = q.getModuleCount(), cell = 12, margin = 4, size = (n + margin * 2) * cell;
  const cv = $('qrCanvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
  $('qrText').textContent = url; $('qrDl').disabled = false;
  if (!url.startsWith('https://')) toast('提醒：不是 https 網址，手機會打不開鏡頭');
});
$('qrDl').addEventListener('click', () => { const a = document.createElement('a'); a.download = 'poster-qrcode.png'; a.href = $('qrCanvas').toDataURL('image/png'); a.click(); });

/* ─────────── 匯出／匯入 ─────────── */
function collectPaths(o, out = new Set()) {
  if (typeof o === 'string') { if (/^assets\//.test(o)) out.add(o); }
  else if (Array.isArray(o)) o.forEach((v) => collectPaths(v, out));
  else if (o && typeof o === 'object') Object.values(o).forEach((v) => collectPaths(v, out));
  return out;
}
$('exportBtn').addEventListener('click', async () => {
  const btn = $('exportBtn'); btn.disabled = true; btn.textContent = '打包中…';
  try {
    const zip = new window.JSZip();
    const clean = JSON.parse(JSON.stringify(C));
    clean.version = C.version = (+C.version || 1) + 1; changed();
    zip.file('poster.config.json', JSON.stringify(clean, null, 2));
    const missing = [];
    for (const p of collectPaths(clean)) {
      if (assets.has(p)) zip.file(p, assets.get(p));
      else { try { const r = await fetch(p); if (!r.ok) throw 0; zip.file(p, await r.blob()); } catch (_) { missing.push(p); } }
    }
    zip.file('更新說明.txt', '把壓縮檔裡的 poster.config.json 和 assets 資料夾，上傳到 GitHub 專案的最外層（覆蓋舊檔）。\n上傳後等 1～2 分鐘，手機重新整理就會看到新內容。\n');
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ar-poster-update.zip'; a.click();
    toast(missing.length ? '已下載，但找不到這些檔案：' + missing.join(', ') : '已下載更新包');
  } catch (err) { toast('打包失敗：' + (err.message || err)); }
  btn.disabled = false; btn.textContent = '下載更新包 (.zip)';
});
$('importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    if (/\.json$/i.test(f.name)) { setConfig(JSON.parse(await f.text())); }
    else {
      const zip = await window.JSZip.loadAsync(f);
      const cfgFile = zip.file(/(^|\/)poster\.config\.json$/)[0];
      if (!cfgFile) throw new Error('壓縮檔裡沒有 poster.config.json');
      const root = cfgFile.name.replace(/poster\.config\.json$/, '');
      const cfg = JSON.parse(await cfgFile.async('string'));
      for (const p of collectPaths(cfg)) { const z = zip.file(root + p); if (z) setAsset(p, await z.async('blob')); }
      setConfig(cfg);
    }
    changed(); pushPreview(); toast('已匯入');
  } catch (err) { toast('匯入失敗：' + (err.message || err)); }
});
$('reloadBtn').addEventListener('click', async () => {
  if (!confirm('捨棄這台電腦上的草稿，改用網站上目前的設定？')) return;
  try { localStorage.removeItem('arposter.draft'); } catch (_) {}
  for (const p of [...assets.keys()]) dropAsset(p);
  await DB.clear().catch(() => {});
  setConfig(await loadFromSite()); pushPreview();
  $('saveState').textContent = '';
});

window.__admin = { get C() { return C; }, assets, normalizeConfig };
init();
