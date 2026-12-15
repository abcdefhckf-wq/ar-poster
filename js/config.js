// 讀取 poster.config.json，補上預設值；也提供「大略區域」與座標換算
export const DISTRACTION_IDS = ['phone', 'bird', 'plane', 'cat', 'call', 'alarm', 'rain', 'butterfly', 'ball', 'notify'];

export async function loadConfig(url = 'poster.config.json') {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error('poster.config.json ' + res.status);
  return normalizeConfig(await res.json());
}

export function normalizeConfig(c) {
  c.poster = Object.assign({ image: 'assets/poster.jpg', target: '', aspect: 1.414 }, c.poster || {});
  c.reading = Object.assign({ minSec: 5, maxSec: 10, stayBeforeReadSec: 3, secPerRegion: [2.5, 4] }, c.reading || {});
  c.languages = (c.languages && c.languages.length) ? c.languages : [{ code: 'zh-TW', label: '繁體中文', tts: { lang: 'zh-TW', rate: 1, pitch: 1 } }];
  c.lines = c.lines || {};
  c.lineAudio = c.lineAudio || {};
  c.regions = (c.regions || []).filter((r) => r.w > 0 && r.h > 0);
  c.characters = (c.characters || []).filter((ch) => ch.enabled !== false);
  if (!c.characters.length) c.characters = [{ id: 'cat', type: 'builtin', style: 'cat' }];
  c.distractions = (c.distractions || DISTRACTION_IDS).filter((d) => DISTRACTION_IDS.includes(d));
  if (!c.distractions.length) c.distractions = DISTRACTION_IDS.slice();
  c.highlightMode = c.highlightMode || 'auto';   // auto | precise | coarse
  c.coarseRows = Math.max(2, Math.min(6, c.coarseRows || 3));
  return c;
}

/** 大略區域：把海報上下切成幾條橫帶；有分段時，每條帶子的文字取落在其中的段落 */
export function coarseRegions(c) {
  const n = c.coarseRows, out = [];
  for (let i = 0; i < n; i++) {
    const y = i / n, h = 1 / n;
    const inside = c.regions.filter((r) => { const cy = r.y + r.h / 2; return cy >= y && cy < y + h; });
    const text = {};
    for (const L of c.languages) text[L.code] = inside.map((r) => (r.text && r.text[L.code]) || '').filter(Boolean).join(' ');
    out.push({ id: 'band' + (i + 1), x: 0.04, y: y + 0.01, w: 0.92, h: h - 0.02, text, audio: {}, coarse: true, members: inside.map((r) => r.id) });
  }
  return out;
}

/** 依模式選出實際使用的閱讀區域。precise 需要有分段；鎖定模式（沒有真正對準海報）一律用大略區域 */
export function pickRegions(c, tracked) {
  const precise = c.regions.length > 0 && (c.highlightMode === 'precise' || (c.highlightMode === 'auto' && tracked));
  return precise ? c.regions : coarseRegions(c);
}

/** 海報座標（左上 0,0 到右下 1,1）→ 舞台座標（海報寬 = 1，中心為原點，y 向上） */
export function toStage(c, nx, ny) {
  return { x: nx - 0.5, y: c.poster.aspect * (0.5 - ny) };
}

export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const rand = (a, b) => a + Math.random() * (b - a);
export const line = (c, key, lang) => (c.lines[key] && (c.lines[key][lang] || c.lines[key]['zh-TW'])) || '';

/** 小人用自己的聲音：角色設定 voice → config.voices[voice][lang].lines / .regions。
 *  角色有指定聲音但缺這句時回傳 ''（改用語音合成，不借用別人的錄音）；沒指定聲音才用共用的錄音。 */
export function voiceAudio(c, def, lang, kind, id, region) {
  const v = def && def.voice;
  if (v) {
    const set = c.voices && c.voices[v] && c.voices[v][lang];
    return (set && set[kind] && set[kind][id]) || '';
  }
  if (kind === 'lines') return ((c.lineAudio || {})[id] || {})[lang] || '';
  return (region && region.audio && region.audio[lang]) || '';
}
