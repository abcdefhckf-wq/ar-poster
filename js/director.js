// 導演：控制一次完整演出
//   出場 → 讀海報（5～10 秒）→ 隨機干擾 → 回來 → 高光「那是我剛剛讀到的地方欸」
//   → 若使用者還在原地：用選擇的語言把海報唸完 → 結尾
// 舞台座標：海報寬 = 1，中心為原點，y 向上，海報平面在 z = 0，正面朝 +z（朝向觀看者）。
import * as THREE from 'three';
import { createCharacter, textSprite, FACE_VIEWER, FACE_POSTER, BUILTIN_STYLES } from './characters.js';
import { DISTRACTIONS } from './distractions.js';
import { pickRegions, toStage, pick, rand, line, voiceAudio } from './config.js';
import { say, stopSpeech } from './speech.js';
import { sfx } from './sfx.js';

const EMOJI_FONT = '96px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
class Aborted extends Error {}

export class Director {
  /**
   * @param {object} o
   *   stage: THREE.Group（放在海報錨點或相機前）
   *   config, lang
   *   tracked: 是否真的貼在海報上（決定精準／大略高光）
   *   isPresent(): 使用者是否仍對著海報
   *   ui: { subtitle(text, who), phase(name), done() }
   */
  constructor(o) {
    Object.assign(this, o);
    this.tweens = new Set();
    this.token = 0;
    this.char = null;
    this.lastCharId = null; this.lastDistraction = null;
    this.aspect = this.config.poster.aspect;
    this.floorY = -this.aspect / 2;
    this.z = 0.09;                       // 小人站在海報前方一點
    this.charHeight = 0.36;
    this._buildProps();
  }

  /* ── 場景道具：閱讀點、高光框、影子 ── */
  _buildProps() {
    const s = this.stage;
    // 閱讀點（小小的發光圈）
    this.dot = new THREE.Mesh(new THREE.RingGeometry(0.011, 0.022, 28), new THREE.MeshBasicMaterial({ color: 0x29d3ff, transparent: true, opacity: 0, depthTest: false }));
    this.dot.renderOrder = 5; s.add(this.dot);
    this.dotTrail = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.012), new THREE.MeshBasicMaterial({ color: 0x29d3ff, transparent: true, opacity: 0, depthTest: false }));
    this.dotTrail.renderOrder = 4; s.add(this.dotTrail);
    // 高光：圓形（半透明填色 + 亮邊 + 外圈光暈）
    this.hl = new THREE.Group(); this.hl.visible = false; s.add(this.hl);
    this.hlDisc = new THREE.Group(); this.hl.add(this.hlDisc);
    const mat = (color, op) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthTest: false });
    this.hlFill = new THREE.Mesh(new THREE.CircleGeometry(1, 64), mat(0xffe14d, 0.38)); this.hlFill.renderOrder = 3;
    this.hlRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 72), mat(0xffb703, 0.95)); this.hlRing.renderOrder = 4; this.hlRing.position.z = 0.001;
    this.hlGlow = new THREE.Mesh(new THREE.RingGeometry(1, 1.25, 72), mat(0xffd166, 0.35)); this.hlGlow.renderOrder = 3;
    this.hlDisc.add(this.hlFill, this.hlRing, this.hlGlow);
    this.hlPin = new THREE.Object3D(); this.hlPin.visible = false;
    this.hlMover = null;
    // 影子
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.07, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.scale.y = 0.6; this.shadow.visible = false; s.add(this.shadow);
  }

  /** 高光圓：舞台座標 (x, y)，半徑以海報寬為 1 */
  _setCircle(x, y, r) {
    this.hl.position.set(x, y, 0.002);
    this.hlDisc.scale.setScalar(r);
  }
  _radius(coarse) {
    const h = this.config.highlight || {};
    return coarse ? (h.coarseRadius || 0.14) : (h.radius || 0.07);
  }
  /** 唸某一段時，高光圓沿著那一段一行一行移動 */
  _moveAlong(r, sec) {
    const rows = Math.max(1, Math.round((r.h * this.aspect) / 0.05));
    this.hlMover = { r, rows, t: 0, sec: Math.max(2, sec) };
  }
  _moverPos(m) {
    const p = (m.t / m.sec) % 1;
    const row = Math.min(m.rows - 1, Math.floor(p * m.rows)), u = p * m.rows - row;
    return toStage(this.config, m.r.x + m.r.w * (0.06 + 0.88 * u), m.r.y + m.r.h * ((row + 0.5) / m.rows));
  }
  /** 估計念完一段文字要幾秒（只用來決定高光移動的速度） */
  _estSec(text) {
    const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length;
    const words = text.replace(/[\u3040-\u30ff\u3400-\u9fff]/g, ' ').split(/\s+/).filter(Boolean).length;
    return (cjk * 0.24 + words * 0.4) / ((this.langCfg().tts || {}).rate || 1);
  }

  /* ── 工具：補間動畫、等待、說話 ── */
  _check(tok) { if (tok !== this.token) throw new Aborted(); }
  animate(sec, fn) {
    const tok = this.token;
    return new Promise((resolve, reject) => {
      const tw = { t: 0, sec: Math.max(0.001, sec), fn, resolve, reject, tok };
      this.tweens.add(tw);
    }).then(() => this._check(tok));
  }
  wait(sec) { return this.animate(sec, () => {}); }

  async speak(key, extra = {}) {
    const tok = this.token, c = this.config;
    const text = extra.text != null ? extra.text : line(c, key, this.lang);
    const audio = extra.audio != null ? extra.audio : voiceAudio(c, this.char && this.char.def, this.lang, 'lines', key);
    if (!text && !audio) return;
    this.ui.subtitle(text, extra.who || 'char');
    this.char && this.char.talk(true);
    await say(text, { tts: this.langCfg().tts, audio });
    this.char && this.char.talk(false);
    this._check(tok);
  }
  langCfg() { return this.config.languages.find((l) => l.code === this.lang) || this.config.languages[0]; }

  sprite(text, size) { return textSprite(text, { size, font: EMOJI_FONT }); }

  /* ── 每一格畫面 ── */
  update(dt) {
    dt = Math.min(dt, 0.1);
    for (const tw of [...this.tweens]) {
      if (tw.tok !== this.token) { this.tweens.delete(tw); continue; }
      tw.t += dt;
      const k = Math.min(1, tw.t / tw.sec);
      try { tw.fn(k, dt); } catch (e) { console.error(e); }
      if (k >= 1) { this.tweens.delete(tw); tw.resolve(); }
    }
    if (this.char) {
      this.char.update(dt);
      this.shadow.position.set(this.char.root.position.x, this.floorY + 0.002, this.char.root.position.z);
    }
    if (this.hl.visible) {
      const pulse = 0.75 + 0.25 * Math.sin(performance.now() / 180);
      this.hlRing.material.opacity = 0.95 * this._hlK * pulse;
      this.hlFill.material.opacity = 0.38 * this._hlK;
      this.hlGlow.material.opacity = 0.35 * this._hlK * (1 - pulse * 0.6);
      this.hlGlow.scale.setScalar(1 + 0.12 * Math.sin(performance.now() / 260));
      if (this.hlMover) {
        const m = this.hlMover; m.t += dt;
        const q = this._moverPos(m);
        this.hl.position.x += (q.x - this.hl.position.x) * Math.min(1, dt * 6);
        this.hl.position.y += (q.y - this.hl.position.y) * Math.min(1, dt * 6);
      }
    }
  }

  /* ── 對外 ── */
  stop() {
    this.token++;
    stopSpeech();
    for (const tw of this.tweens) tw.resolve();
    this.tweens.clear();
    if (this.char) { this.char.dispose(); this.char = null; }
    this.hl.visible = false; this.hlMover = null; this.shadow.visible = false;
    this.dot.material.opacity = 0; this.dotTrail.material.opacity = 0;
    // 清掉干擾動畫留下的物件
    [...this.stage.children].forEach((o) => { if (o.userData.temp) o.removeFromParent(); });
  }

  /** 跳過「把海報唸完」 */
  skipReading() { this._skip = true; stopSpeech(); }

  async run() {
    this.stop();
    const tok = this.token;
    this._skip = false;
    try {
      await this._show(tok);
    } catch (e) {
      if (!(e instanceof Aborted)) console.error(e);
      return;
    }
    if (tok === this.token) this.ui.done();
  }

  async _show(tok) {
    const c = this.config;
    const regions = pickRegions(c, this.tracked);
    this.ui.phase('intro');

    // 1. 選角色（盡量不跟上次一樣）
    // 只用這版程式認得的造型（萬一設定比程式新，也不會退回預設的貓）
    const known = c.characters.filter((d) => d.type === 'gltf' || BUILTIN_STYLES.includes(d.style));
    const cast = known.length ? known : c.characters;
    let pool = cast.filter((d) => d.id !== this.lastCharId);
    if (!pool.length) pool = cast;
    const def = pick(pool); this.lastCharId = def.id;
    const ch = await createCharacter(def, this.charHeight);
    this._check(tok);
    this.char = ch;
    ch.root.position.set(-0.36, this.floorY, this.z);
    ch.root.scale.setScalar(0.001);
    this.stage.add(ch.root);
    this.shadow.visible = true;
    sfx('pop');
    ch.face(FACE_VIEWER);
    await this.animate(0.5, (k) => { const b = 1 + Math.sin(k * Math.PI) * 0.25; ch.root.scale.setScalar(Math.max(0.001, k * b)); });
    ch.root.scale.setScalar(1);
    ch.setPose('wave');
    await this.speak('intro');
    ch.setPose('idle');

    // 2. 讀海報 5～10 秒
    this.ui.phase('reading');
    const readSec = rand(c.reading.minSec, c.reading.maxSec);
    const stop = await this._read(tok, regions, readSec);

    // 3. 干擾
    this.ui.phase('distraction');
    this._fadeDot(0);
    ch.emote('❗', 1);
    ch.face(FACE_VIEWER);
    await this.speak('distracted');
    let ids = c.distractions.filter((d) => d !== this.lastDistraction);
    if (!ids.length) ids = c.distractions;
    const did = pick(ids); this.lastDistraction = did;
    this.ui.phase('distraction:' + did);
    ch.lookAt(null);
    await DISTRACTIONS[did](this._ctx(tok));
    this._check(tok);
    ch.setPose('idle'); ch.talk(false);

    // 4. 回來，高光
    this.ui.phase('back');
    const rx = this._standX(stop.region);
    ch.face(FACE_POSTER);
    await ch.walkTo(rx, 0.3); this._check(tok);
    ch.face(FACE_VIEWER); ch.setPose('think'); ch.emote('🤔', 1.6);
    await this.speak('back');
    // 精準：圓圈在被打斷的那個點；大略：圓圈大一點，在那一帶的中間
    const coarse = !!stop.region.members;
    if (coarse) { const mid = toStage(c, 0.5, stop.region.y + stop.region.h / 2); this._setCircle(stop.point.x * 0.5, mid.y, this._radius(true)); }
    else this._setCircle(stop.point.x, stop.point.y, this._radius(false));
    this.hlMover = null;
    this.hl.visible = true; this._hlK = 0;
    sfx('sparkle');
    await this.animate(0.5, (k) => { this._hlK = k; this.hl.scale.setScalar(1 + (1 - k) * 0.15); });
    ch.lookAt(this.hl.position.clone());
    ch.face(FACE_VIEWER + (this.hl.position.x > ch.root.position.x ? 0.5 : -0.5));
    ch.setPose('point'); ch.hop(); ch.emote('💡', 2);
    this.ui.phase('highlight');
    await this.speak('highlight');
    ch.setPose('idle');

    // 5. 還在原地的話，把海報唸完
    await this.wait(c.reading.stayBeforeReadSec);
    if (!this.isPresent()) { this.ui.phase('left'); return; }
    this.ui.phase('readAll');
    ch.face(FACE_VIEWER); ch.setPose('cheer');
    await this.speak('readAll');
    ch.setPose('idle');
    const all = c.regions.length ? c.regions : regions;
    // 從被打斷的段落開始唸（設定 readAllFrom = "start" 則從頭）
    let start = 0;
    if (c.readAllFrom !== 'start') {
      const i = all.findIndex((r) => r.id === stop.region.id || (stop.region.members || []).includes(r.id));
      start = Math.max(0, i);
    }
    const order = all.slice(start).concat(all.slice(0, start));
    for (const r of order) {
      if (this._skip) break;
      const text = (r.text && r.text[this.lang]) || '';
      const audio = voiceAudio(c, this.char && this.char.def, this.lang, 'regions', r.id, r);
      if (!text && !audio) continue;
      const x = this._standX(r);
      ch.face(FACE_POSTER);
      await ch.walkTo(x, 0.35); this._check(tok);
      const mid = toStage(c, r.x + r.w / 2, r.y + r.h / 2);
      ch.lookAt(new THREE.Vector3(mid.x, mid.y, 0));
      ch.face(FACE_VIEWER + (mid.x > x ? 0.6 : -0.6));
      ch.setPose('read');
      // 高光圓移到這一段開頭，念的時候跟著一行一行往下
      const p0 = toStage(c, r.x + r.w * 0.06, r.y + r.h * 0.5 / Math.max(1, Math.round((r.h * this.aspect) / 0.05)));
      this._setCircle(p0.x, p0.y, this._radius(false));
      this._hlK = 1; this.hl.visible = true;
      this._moveAlong(r, this._estSec(text || ''));
      this.ui.phase('readAll:' + r.id);
      await this.speak(null, { text, audio, who: 'poster' });
    }
    this._skip = false;
    this.hl.visible = false; this.hlMover = null;

    // 6. 結尾
    this.ui.phase('end');
    ch.lookAt(null); ch.face(FACE_VIEWER); ch.setPose('wave');
    await this.speak('end');
    ch.setPose('cheer'); ch.hop(); sfx('ding');
    await this.wait(0.8);
    ch.setPose('idle');
  }

  /** 小人站的 x：閱讀區塊下方，但不擋在正中間 */
  _standX(r) {
    const cx = r.x + r.w / 2 - 0.5;
    return THREE.MathUtils.clamp(cx - 0.18, -0.4, 0.4);
  }

  /** 讀海報：閱讀點沿著一行一行移動；時間到就停在當下的位置 */
  async _read(tok, regions, readSec) {
    const c = this.config, ch = this.char;
    let idx = 0, elapsed = 0, result = null;
    this._fadeDot(0.85);
    while (!result) {
      const r = regions[idx % regions.length];
      const dwell = rand(c.reading.secPerRegion[0], c.reading.secPerRegion[1]);
      const rows = Math.max(2, Math.round((r.h * this.aspect) / 0.05));
      ch.face(FACE_POSTER + 0.6);
      const walk = ch.walkTo(this._standX(r), 0.3);
      ch.setPose('read');
      const left = readSec - elapsed;
      const sec = Math.min(dwell, left);
      let last = null;
      await this.animate(sec, (k) => {
        const p = (k * sec) / dwell;                      // 這一段讀到的比例
        const row = Math.min(rows - 1, Math.floor(p * rows));
        const u = p * rows - row;
        const nx = r.x + r.w * (0.04 + 0.92 * u), ny = r.y + r.h * ((row + 0.5) / rows);
        const s = toStage(c, nx, ny);
        this.dot.position.set(s.x, s.y, 0.004);
        const x0 = toStage(c, r.x + r.w * 0.04, ny).x;
        this.dotTrail.scale.x = Math.max(0.001, s.x - x0);
        this.dotTrail.position.set((s.x + x0) / 2, s.y - 0.012, 0.003);
        last = { x: s.x, y: s.y };
        ch.lookAt(new THREE.Vector3(s.x, s.y, 0));
        if (!ch.walking) ch.face(FACE_POSTER + (s.x > ch.root.position.x ? -0.6 : 0.6));
      });
      await Promise.race([walk, this.wait(0.01)]);
      elapsed += sec;
      if (elapsed >= readSec - 1e-3) result = { region: r, point: last };
      else idx++;
    }
    this._check(tok);
    ch.setPose('idle');
    return result;
  }

  _fadeDot(to) {
    const m1 = this.dot.material, m2 = this.dotTrail.material, from = m1.opacity;
    this.animate(0.3, (k) => { m1.opacity = from + (to - from) * k; m2.opacity = (from + (to - from) * k) * 0.35; }).catch(() => {});
  }

  /** 干擾動畫用的工具包 */
  _ctx(tok) {
    const self = this;
    const stage = {
      add: (o) => { o.userData.temp = true; self.stage.add(o); }
    };
    return {
      stage, char: this.char, floorY: this.floorY, z: this.z, aspect: this.aspect, lang: this.lang,
      animate: (s, fn) => this.animate(s, fn),
      wait: (s) => this.wait(s),
      sprite: (t, size) => this.sprite(t, size),
      sfx,
      subtitle: (t) => this.ui.subtitle(t, 'char')
    };
  }
}
