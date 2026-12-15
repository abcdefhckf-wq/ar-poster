// 10 種干擾動畫。每一種是一個 async 函式：吸引小人注意、讓他離開閱讀，約 3～4 秒。
// ctx 由 director.js 提供：
//   stage（舞台 Group）、char（小人）、floorY、z、aspect、lang、
//   animate(sec, k => {})：在主迴圈中執行的補間動畫，回傳 Promise
//   wait(sec)、sprite(text, size, opts)、sfx(name)、subtitle(text)
import * as THREE from 'three';
import { FACE_VIEWER } from './characters.js';

const WORDS = {
  hello:  { 'zh-TW': '喂？', en: 'Hello?', ja: 'もしもし？', id: 'Halo?' },
  hey:    { 'zh-TW': '欸～！', en: 'Hey~!', ja: 'おーい！', id: 'Hei~!' },
  newMsg: { 'zh-TW': '新訊息', en: 'New message', ja: '新着メッセージ', id: 'Pesan baru' },
  wait:   { 'zh-TW': '等等我！', en: 'Wait for me!', ja: '待って！', id: 'Tunggu!' }
};
const w = (key, lang) => WORDS[key][lang] || WORDS[key].en;
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => k * k * (3 - 2 * k);

/** 文字卡片貼圖（通知、喊話用） */
function cardSprite(text, size, { bg = '#ffffff', fg = '#14213D', border = '#2f5d8c' } = {}) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 192;
  const g = cv.getContext('2d');
  g.fillStyle = bg; g.strokeStyle = border; g.lineWidth = 10;
  g.beginPath(); g.roundRect(10, 10, 492, 172, 48); g.fill(); g.stroke();
  g.fillStyle = fg; g.font = 'bold 72px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 100, 460);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(size, size * 192 / 512, 1); sp.renderOrder = 11;
  return sp;
}

export const DISTRACTIONS = {
  /** 手機響：撿起來接電話 */
  async phone(c) {
    const x = THREE.MathUtils.clamp(c.char.root.position.x + 0.16, -0.42, 0.42);
    const p = c.sprite('📱', 0.09); p.position.set(x, c.floorY + 0.04, c.z); c.stage.add(p);
    c.sfx('ring'); c.char.emote('❗', 1.2);
    await c.animate(1.2, (k) => { p.position.x = x + Math.sin(k * 60) * 0.006; c.char.lookAt(p.position); });
    await c.char.walkTo(x - 0.05);
    c.char.face(FACE_VIEWER); c.char.setPose('phone'); c.char.talk(true); c.subtitle(w('hello', c.lang));
    await c.animate(1.4, (k) => { p.position.set(c.char.root.position.x + 0.06, lerp(c.floorY + 0.04, c.floorY + c.char.height * 0.8, Math.min(1, k * 3)), c.z + 0.03); });
    c.char.talk(false); c.char.setPose('idle'); p.removeFromParent();
  },
  /** 小鳥飛過：頭跟著轉 */
  async bird(c) {
    const b = c.sprite('🐦', 0.1); c.stage.add(b);
    const y0 = c.floorY + c.char.height * 1.6;
    c.sfx('chirp'); c.char.emote('🎵', 2.2);
    c.char.face(FACE_VIEWER);
    await c.animate(3, (k) => {
      b.position.set(lerp(-0.7, 0.7, k), y0 + Math.sin(k * 14) * 0.04, c.z + 0.05);
      c.char.lookAt(b.position);
      if (k > 0.5) c.char.root.position.x = lerp(c.char.root.position.x, Math.min(0.42, b.position.x - 0.1), 0.02);
    });
    b.removeFromParent();
  },
  /** 紙飛機飛來打到頭 */
  async plane(c) {
    const pl = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 3), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    pl.rotation.z = Math.PI / 2; c.stage.add(pl);
    const head = new THREE.Vector3(c.char.root.position.x, c.floorY + c.char.height * 0.9, c.z);
    c.sfx('whoosh');
    await c.animate(1.1, (k) => { pl.position.set(lerp(0.75, head.x + 0.04, k), lerp(head.y + 0.3, head.y, ease(k)) + Math.sin(k * 9) * 0.02, c.z + 0.02); c.char.lookAt(pl.position); });
    c.sfx('bonk'); c.char.hop(); c.char.emote('💫', 1.6);
    await c.animate(0.8, (k) => { pl.position.y -= 0.01; pl.rotation.x += 0.3; });
    pl.removeFromParent(); pl.geometry.dispose();
    c.char.face(FACE_VIEWER); c.char.setPose('shrug'); c.char.emote('❓', 1.4);
    await c.wait(1.2); c.char.setPose('idle');
  },
  /** 貓咪跑過：追出去 */
  async cat(c) {
    const cat = c.sprite('🐈', 0.11); c.stage.add(cat);
    c.sfx('meow'); c.char.emote('😺', 1.5);
    const run = c.animate(1.6, (k) => { cat.position.set(lerp(0.75, -0.8, k), c.floorY + 0.05 + Math.abs(Math.sin(k * 20)) * 0.02, c.z + 0.04); c.char.lookAt(cat.position); });
    await c.wait(0.5); c.subtitle(w('wait', c.lang));
    await c.char.walkTo(-0.62, 0.45);
    await run; cat.removeFromParent();
    await c.wait(0.6);
  },
  /** 有人在旁邊叫 */
  async call(c) {
    const bub = cardSprite(w('hey', c.lang), 0.3, { border: '#d94f4f' });
    bub.position.set(-0.5, c.floorY + c.char.height * 1.45, c.z); c.stage.add(bub);
    c.sfx('pop'); c.char.emote('❓', 1.6);
    c.char.lookAt(bub.position); c.char.face(-Math.PI / 2);
    await c.animate(0.4, (k) => { bub.scale.set(0.3 * k, 0.3 * k * 192 / 512, 1); });
    await c.char.walkTo(Math.max(-0.42, c.char.root.position.x - 0.15));
    c.char.face(-Math.PI / 2); c.char.setPose('wave');
    await c.wait(1.6);
    c.char.setPose('idle'); bub.removeFromParent();
  },
  /** 鬧鐘響：嚇一跳去關掉 */
  async alarm(c) {
    const x = THREE.MathUtils.clamp(c.char.root.position.x - 0.18, -0.42, 0.42);
    const a = c.sprite('⏰', 0.1); a.position.set(x, c.floorY + 0.05, c.z); c.stage.add(a);
    c.sfx('alarm'); c.char.hop(); c.char.emote('😱', 1.2);
    await c.animate(1.0, (k) => { a.position.x = x + Math.sin(k * 80) * 0.008; c.char.lookAt(a.position); });
    await c.char.walkTo(x + 0.06);
    c.char.setPose('point'); c.sfx('alarm');
    await c.animate(1.0, (k) => { a.position.x = x + Math.sin(k * 80) * 0.008 * (1 - k); });
    c.char.setPose('idle'); a.removeFromParent(); await c.wait(0.4);
  },
  /** 頭上下雨：撐傘躲開 */
  async rain(c) {
    const cloud = c.sprite('🌧️', 0.2); c.stage.add(cloud);
    const cx = c.char.root.position.x;
    cloud.position.set(cx, c.floorY + c.char.height * 1.9, c.z); c.sfx('rain');
    const drops = [];
    for (let i = 0; i < 6; i++) { const d = c.sprite('💧', 0.04); c.stage.add(d); drops.push(d); }
    c.char.emote('☔', 2.5); c.char.lookAt(cloud.position);
    const umb = c.sprite('☂️', 0.16); c.char.root.add(umb); umb.position.set(0, c.char.height * 1.15, 0);
    const go = c.char.walkTo(THREE.MathUtils.clamp(cx + (cx > 0 ? -0.25 : 0.25), -0.42, 0.42), 0.3);
    await c.animate(2.4, (k) => {
      drops.forEach((d, i) => { const ph = (k * 3 + i / 6) % 1; d.position.set(cx - 0.08 + (i % 3) * 0.08, cloud.position.y - 0.05 - ph * c.char.height * 1.6, c.z); });
      cloud.position.x = cx + Math.sin(k * 3) * 0.02;
    });
    await go;
    drops.forEach((d) => d.removeFromParent()); cloud.removeFromParent(); umb.removeFromParent();
  },
  /** 蝴蝶繞著頭飛 */
  async butterfly(c) {
    const b = c.sprite('🦋', 0.08); c.stage.add(b);
    c.sfx('sparkle'); c.char.emote('😍', 2);
    const cx = c.char.root.position.x, cy = c.floorY + c.char.height * 1.05;
    await c.animate(3.2, (k) => {
      const a = k * Math.PI * 4;
      b.position.set(cx + Math.cos(a) * 0.14, cy + Math.sin(a * 2) * 0.05, c.z + Math.sin(a) * 0.12);
      c.char.lookAt(b.position);
      c.char.face(Math.atan2(b.position.x - cx, b.position.z - c.z));
    });
    b.removeFromParent();
  },
  /** 足球滾過來：踢回去 */
  async ball(c) {
    const ball = c.sprite('⚽', 0.07); c.stage.add(ball);
    const tx = c.char.root.position.x + 0.08;
    await c.animate(1.4, (k) => {
      const bx = lerp(0.75, tx, k); const hop = Math.abs(Math.sin(k * Math.PI * 3)) * 0.12 * (1 - k);
      ball.position.set(bx, c.floorY + 0.035 + hop, c.z + 0.03);
      if (Math.abs(Math.sin(k * Math.PI * 3)) < 0.05) c.sfx('bounce');
      c.char.lookAt(ball.position);
    });
    c.char.emote('⚡', 1); c.char.face(Math.PI / 2); c.char.hop(); c.sfx('kick');
    await c.animate(1.0, (k) => { ball.position.set(lerp(tx, -0.8, k), c.floorY + 0.035 + Math.sin(k * Math.PI) * 0.4, c.z + 0.03); c.char.lookAt(ball.position); });
    ball.removeFromParent(); c.char.setPose('cheer'); await c.wait(0.9); c.char.setPose('idle');
  },
  /** 跳出通知 */
  async notify(c) {
    const card = cardSprite('💬 ' + w('newMsg', c.lang), 0.34);
    card.position.set(0.2, c.floorY + c.char.height * 1.7, c.z); c.stage.add(card);
    c.sfx('ding'); c.char.emote('❗', 1.2);
    await c.animate(0.35, (k) => { card.scale.set(0.34 * ease(k), 0.34 * ease(k) * 192 / 512, 1); });
    c.char.lookAt(card.position); c.char.face(FACE_VIEWER); c.char.setPose('phone');
    await c.wait(1.4);
    c.char.setPose('think'); c.char.emote('🤔', 1.3);
    await c.wait(1.2);
    await c.animate(0.3, (k) => { card.material.opacity = 1 - k; });
    card.removeFromParent(); c.char.setPose('idle');
  }
};
