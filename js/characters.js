// 3D 小人：內建 4 種 Q 版造型（程式生成），以及可匯入的 GLB 模型。
// 兩者提供相同的介面給導演程式（director.js）使用：
//   root（Object3D）、update(dt)、walkTo(x)、face(angle)、lookAt(stagePoint)、setPose(name)、
//   talk(on)、hop()、emote(text, sec)、dispose()
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const FACE_VIEWER = 0, FACE_POSTER = Math.PI;
const GLTF_CACHE = new Map();
const TEX_CACHE = new Map();               // 照片貼圖只解碼一次
export { FACE_VIEWER, FACE_POSTER };

/* ── 共用：卡通材質、表情貼圖 ── */
let toonGradient = null;
function toon(color, extra = {}) {
  if (!toonGradient) {
    toonGradient = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
    toonGradient.minFilter = toonGradient.magFilter = THREE.NearestFilter;
    toonGradient.needsUpdate = true;
  }
  return new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: toonGradient }, extra));
}

export function textSprite(text, { size = 0.25, bg = null, color = '#14213D', font = 'bold 96px sans-serif' } = {}) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  if (bg) { g.fillStyle = bg; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill(); }
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = color;
  g.fillText(text, 64, 70);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(size, size, size);
  sp.renderOrder = 10;
  return sp;
}

const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const angDamp = (a, b, k, dt) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * (1 - Math.exp(-k * dt)); };

/* ── 基底類別：移動、轉向、表情泡泡 ── */
class CharacterBase {
  constructor(height) {
    this.root = new THREE.Group();
    this.height = height;          // 舞台單位（海報寬 = 1）
    this.facing = FACE_POSTER;
    this.targetX = null; this.speed = 0.22; this._arrive = null;
    this.look = null;              // 舞台座標（root 的父物件座標系）
    this.talking = false; this.pose = 'idle';
    this.emoteSprite = null; this.emoteUntil = 0; this.t = 0;
    this.walking = false;
  }
  walkTo(x, speed) {
    this.targetX = x; if (speed) this.speed = speed;
    return new Promise((res) => { if (this._arrive) this._arrive(); this._arrive = res; });
  }
  face(angle) { this.facing = angle; }
  lookAt(p) { this.look = p ? p.clone() : null; }
  setPose(p) { this.pose = p; }
  talk(on) { this.talking = on; }
  emote(text, sec = 1.6, bg = '#ffffff') {
    if (this.emoteSprite) this.root.remove(this.emoteSprite);
    this.emoteSprite = textSprite(text, { size: this.height * 0.42, bg });
    this.emoteSprite.position.set(this.height * 0.35, this.height * 1.25, 0);
    this.root.add(this.emoteSprite);
    this.emoteUntil = this.t + sec;
  }
  _updateMove(dt) {
    this.walking = false;
    if (this.targetX != null) {
      const dx = this.targetX - this.root.position.x;
      if (Math.abs(dx) < 0.004) {
        this.root.position.x = this.targetX; this.targetX = null;
        const r = this._arrive; this._arrive = null; r && r();
      } else {
        this.walking = true;
        this.root.position.x += Math.sign(dx) * Math.min(Math.abs(dx), this.speed * dt);
        this.root.rotation.y = angDamp(this.root.rotation.y, dx > 0 ? Math.PI / 2 : -Math.PI / 2, 10, dt);
      }
    }
    if (!this.walking) this.root.rotation.y = angDamp(this.root.rotation.y, this.facing, 8, dt);
    if (this.emoteSprite) {
      const k = this.emoteUntil - this.t;
      this.emoteSprite.material.opacity = Math.max(0, Math.min(1, k * 3));
      this.emoteSprite.position.y = this.height * (1.2 + 0.05 * Math.sin(this.t * 6));
      if (k <= 0) { this.root.remove(this.emoteSprite); this.emoteSprite = null; }
    }
  }
  /** 把舞台座標的注視點轉成頭部的偏航／俯仰角 */
  _lookAngles(headWorldY) {
    if (!this.look || !this.root.parent) return { yaw: 0, pitch: 0 };
    const local = this.root.worldToLocal(this.root.parent.localToWorld(this.look.clone()));
    local.y -= headWorldY;
    const yaw = Math.atan2(local.x, local.z);
    const pitch = -Math.atan2(local.y, Math.hypot(local.x, local.z));
    return { yaw: THREE.MathUtils.clamp(yaw, -1.1, 1.1), pitch: THREE.MathUtils.clamp(pitch, -0.45, 0.4) };
  }
  dispose() {
    // 快取共用的模型、貼圖不釋放，下次出場就不用重新上傳到 GPU
    this.root.traverse((o) => {
      if (o.userData.shared) return;
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => { if (m.map && !m.map.userData.cached) m.map.dispose(); m.dispose(); });
    });
    this.root.removeFromParent();
  }
}


/* ── 直接插在頭上的手腳（沒有身體），只有皮膚：不穿衣服、褲子、鞋子 ── */
const LIMB = { legLen: 0.42, hipX: 0.1, armLen: 0.36 };
const LIMB_SKIN = 0xc29282;
function buildLimbs(parent, shoulderX, shoulderY, skinColor = LIMB_SKIN) {
  const skin = toon(skinColor);
  const legs = [-1, 1].map((side) => {
    const hip = new THREE.Group(); hip.position.set(side * LIMB.hipX, LIMB.legLen, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, LIMB.legLen - 0.1, 4, 10), skin); leg.position.y = -LIMB.legLen / 2 + 0.02; hip.add(leg);
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), skin); foot.scale.set(0.85, 0.5, 1.5); foot.position.set(0, -LIMB.legLen + 0.025, 0.035); hip.add(foot);
    parent.add(hip); return hip;
  });
  const arms = [-1, 1].map((side) => {
    const g = new THREE.Group(); g.position.set(side * shoulderX, shoulderY, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, LIMB.armLen - 0.1, 4, 10), skin); arm.position.y = -LIMB.armLen / 2 + 0.02; g.add(arm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), skin); hand.scale.set(0.9, 1.15, 0.7); hand.position.y = -LIMB.armLen + 0.015; g.add(hand);
    const th = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 6), skin); th.scale.set(1, 1.6, 1); th.position.set(-side * 0.035, -LIMB.armLen + 0.03, 0.02); g.add(th);
    parent.add(g); return g;
  });
  return { legs, arms };
}
/** 手腳動作（走路擺動、指、揮手…），內建小人和 GLB 共用 */
function animateLimbs(ch, dt) {
  const t = ch.t, walkK = ch.walking ? 1 : 0;
  const sw = Math.sin(t * 11) * 0.6 * walkK;
  ch.legs[0].rotation.x = damp(ch.legs[0].rotation.x, sw, 14, dt);
  ch.legs[1].rotation.x = damp(ch.legs[1].rotation.x, -sw, 14, dt);
  // [左臂前後, 左臂外張, 右臂前後, 右臂外張]（前後：負值往前抬；外張：正值往外）
  const P = {
    idle: [0, 0.15, 0, 0.15], walk: [sw, 0.15, -sw, 0.15],
    point: [0, 0.15, -1.1, 1.25], wave: [0, 0.15, -0.2, 2.5 + Math.sin(t * 10) * 0.35],
    phone: [0, 0.15, -2.5, -0.35], think: [-2.1, -0.45, 0, 0.15],
    cheer: [-0.3, 2.6, -0.3, 2.6], shrug: [-0.5, 0.95, -0.5, 0.95], read: [-1.15, -0.3, -1.15, -0.3]
  };
  const pose = ch.walking ? P.walk : (P[ch.pose] || P.idle);
  ch.arms[0].rotation.x = damp(ch.arms[0].rotation.x, pose[0], 10, dt);
  ch.arms[0].rotation.z = damp(ch.arms[0].rotation.z, -pose[1], 10, dt);
  ch.arms[1].rotation.x = damp(ch.arms[1].rotation.x, pose[2], 10, dt);
  ch.arms[1].rotation.z = damp(ch.arms[1].rotation.z, pose[3], 10, dt);
  return sw;
}

/* ── 內建 Q 版小人 ── */
const STYLES = {
  // 貓咪：橘色毛、白肚子、白腳掌
  cat:    { skin: 0xf4a259, shirt: 0xf4a259, pants: 0xf4a259, hair: 0xf4a259, shoe: 0xfff6ea, hand: 0xfff6ea, belly: 0xfff6ea, blush: 0xff8f9e },
  // 小龍（原創）：薄荷綠、奶油色肚子
  dragon: { skin: 0x7ccf9a, shirt: 0x7ccf9a, pants: 0x7ccf9a, hair: 0x4fa577, shoe: 0x4fa577, hand: 0x7ccf9a, belly: 0xfff1c9, blush: 0xff9aa8 },
  // 捲髮男孩：深膚色、黑色捲髮、橘紅帽 T、牛仔褲
  curly:  { skin: 0x8d5a3b, shirt: 0xe76f51, pants: 0x3d5a80, hair: 0x1b1410, shoe: 0xf5f5f5, hand: 0x8d5a3b, blush: 0xc0605a },
  // 牛：白底黑斑、粉紅鼻子
  cow:    { skin: 0xf7f4ef, shirt: 0xf7f4ef, pants: 0xf7f4ef, hair: 0x222222, shoe: 0x4a4a4a, hand: 0xf7f4ef, belly: 0xf7f4ef, blush: 0xffb3b3 },
  // 金髮大頭：只有頭，浮在空中（依設計者照片做的 Q 版）
  meq:    { skin: 0xf1c9a5, hair: 0xf3e7b3, blush: 0xe89a86, headOnly: true },
  // 寫實大頭：用設計者的照片貼在頭上（assets/me-face.png）
  me:     { skin: 0xc29a88, hair: 0xe6d9aa, limbs: true, photo: 'assets/me-face.png' },
  // 螺旋槳帽蛋頭：照片蛋頭＋原創四色螺旋槳帽，飛在空中
  meprop: { skin: 0xc29a88, hair: 0xe6d9aa, limbs: true, propeller: true, photo: 'assets/me-face.png' },
  // 組員蛋頭：組員照片（黑色平頭）
  mate:   { skin: 0xd2a487, hair: 0x2a2726, limbs: true, buzz: true, limbSkin: 0xd4a68c, photo: 'assets/mate-face.png',
            face: { cx: 830, cy: 1078, hw: 670, ry: 0.451, eyes: [[510, 890], [1120, 875]], mouth: [830, 1530], lid: 0xdcae94 } },
  // 近拍蛋頭：設計者本人的近拍照（頭頂接立體金髮）
  meclose: { skin: 0xb68f82, hair: 0xe6d9aa, limbs: true, limbSkin: 0xb98f82, photo: 'assets/me-close-face.png',
            face: { cx: 860, cy: 875, hw: 800, ry: 0.478, eyes: [[400, 620], [1330, 600]], mouth: [870, 1730], lid: 0xb08a7e } }
};

const C_OF = (st) => STYLES[st] || STYLES.cat;

class BuiltinCharacter extends CharacterBase {
  constructor(style = 'cat', height = 0.3, def = {}) {
    super(height);
    this.def = def || {};
    this.style = STYLES[style] ? style : 'cat';
    const C = this.C = STYLES[this.style];
    const s = height / (C_OF(style).limbs ? 1.3 : 1.6);   // 模型以 1.6 單位高建模（頭＋手腳的 1.3），再縮放
    const body = this.body = new THREE.Group();
    body.scale.setScalar(s);
    this.root.add(body);

    if (C.limbs) {
      this.legs = []; this.arms = [];             // 等頭做好再接手腳（_photoHead 裡）
    } else if (C.headOnly) {
      // 只有頭：手腳是空的群組，讓動畫程式照常運作
      this.legs = [new THREE.Group(), new THREE.Group()];
      this.arms = [new THREE.Group(), new THREE.Group()];
    } else {
      // 腿
      const legGeo = new THREE.CapsuleGeometry(0.09, 0.22, 4, 10);
      this.legs = [-1, 1].map((side) => {
        const hip = new THREE.Group(); hip.position.set(side * 0.12, 0.42, 0);
        const leg = new THREE.Mesh(legGeo, toon(C.pants)); leg.position.y = -0.18; hip.add(leg);
        const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), toon(C.shoe)); shoe.scale.set(1, 0.6, 1.4); shoe.position.set(0, -0.36, 0.03); hip.add(shoe);
        body.add(hip); return hip;
      });
      // 身體
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.28, 6, 14), toon(C.shirt));
      torso.position.y = 0.7; body.add(torso);
      if (C.belly && C.belly !== C.shirt) {
        const belly = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), toon(C.belly));
        belly.scale.set(1, 1.15, 0.5); belly.position.set(0, 0.66, 0.14); body.add(belly);
      }
      // 手臂（肩膀為樞紐）
      const armGeo = new THREE.CapsuleGeometry(0.065, 0.26, 4, 10);
      this.arms = [-1, 1].map((side) => {
        const sh = new THREE.Group(); sh.position.set(side * 0.27, 0.86, 0);
        const arm = new THREE.Mesh(armGeo, toon(C.shirt)); arm.position.y = -0.17; sh.add(arm);
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), toon(C.hand)); hand.position.y = -0.34; sh.add(hand);
        sh.rotation.z = side * 0.15;
        body.add(sh); return sh;
      });
    }
    // 頭（脖子為樞紐）
    const head = this.head = new THREE.Group(); head.position.y = C.headOnly ? 0.12 : 0.98; body.add(head);
    if (C.photo) { this._photoHead(C); this.blinkAt = 2; return; }
    if (C.headOnly) head.scale.setScalar(1.7);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.33, 24, 20), toon(C.skin));
    skull.position.y = 0.3; head.add(skull);
    if (this.style === 'meq') skull.scale.set(1.08, 0.98, 1);
    this.eyeOpen = this.style === 'meq' ? 0.62 : 1.25;
    // 眼睛、腮紅、嘴巴
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1b1b2a });
    const eyeY = this.style === 'cow' ? 0.38 : 0.32;
    this.eyes = [-1, 1].map((side) => {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), eyeMat);
      e.scale.set(this.style === 'meq' ? 1.3 : 1, this.eyeOpen, 0.6); e.position.set(side * 0.125, eyeY, 0.3); head.add(e);
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff })); hl.position.set(0.018, 0.022, 0.04); e.add(hl);
      return e;
    });
    if (this.style !== 'cow') {
      [-1, 1].forEach((side) => { const b = new THREE.Mesh(new THREE.CircleGeometry(0.045, 14), new THREE.MeshBasicMaterial({ color: C.blush, transparent: true, opacity: this.style === 'curly' ? 0.45 : this.style === 'meq' ? 0.3 : 0.7 })); b.position.set(side * 0.2, 0.24, 0.3); b.lookAt(side * 0.6, 0.24, 1.2); head.add(b); });
    }
    this.mouth = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), new THREE.MeshBasicMaterial({ color: 0x8a2b2b }));
    this.mouth.scale.set(1.2, 0.35, 0.4); this.mouth.position.set(0, 0.2, 0.31); head.add(this.mouth);
    this._accessories(C);
    this.blinkAt = 2;
  }

  _accessories(C) {
    const head = this.head, body = this.body;
    const basic = (color) => new THREE.MeshBasicMaterial({ color });
    if (this.style === 'cat') {
      // 耳朵（外橘內粉）
      [-1, 1].forEach((side) => {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.2, 4), toon(C.skin)); ear.position.set(side * 0.19, 0.6, 0); ear.rotation.z = -side * 0.35; head.add(ear);
        const inner = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.12, 4), toon(0xffb3c1)); inner.position.set(side * 0.185, 0.58, 0.035); inner.rotation.z = -side * 0.35; head.add(inner);
      });
      // 嘴鼻（白色）、粉紅鼻頭、鬍鬚
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), toon(C.belly)); muzzle.scale.set(1.3, 0.8, 0.6); muzzle.position.set(0, 0.2, 0.27); head.add(muzzle);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), basic(0xff7f96)); nose.position.set(0, 0.245, 0.335); head.add(nose);
      [-1, 1].forEach((side) => [-0.03, 0.01].forEach((dy, k) => {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.22, 4), basic(0x5a4030));
        w.rotation.z = Math.PI / 2 + side * (k ? -0.12 : 0.12); w.position.set(side * 0.2, 0.22 + dy, 0.3); head.add(w);
      }));
      this.mouth.position.set(0, 0.16, 0.335);
      // 額頭條紋
      [-0.07, 0, 0.07].forEach((x) => { const st = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.09, 0.02), toon(0xd9822b)); st.position.set(x, 0.55, 0.22); st.rotation.x = -0.6; head.add(st); });
      const tail = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.04, 8, 20, Math.PI * 1.2), toon(C.skin)); tail.position.set(0.05, 0.5, -0.22); tail.rotation.y = Math.PI / 2; body.add(tail); this.tail = tail;
    } else if (this.style === 'dragon') {
      // 小角、背鰭、小翅膀、尾巴（原創造型）
      [-1, 1].forEach((side) => { const horn = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 10), toon(0xfff1c9)); horn.position.set(side * 0.14, 0.62, -0.02); horn.rotation.z = -side * 0.3; head.add(horn); });
      [0.62, 0.48, 0.34].forEach((y, i) => { const sp = new THREE.Mesh(new THREE.ConeGeometry(0.045 - i * 0.008, 0.1, 6), toon(C.hair)); sp.position.set(0, 0.3 + y * 0.5, -0.3 + i * 0.02); sp.rotation.x = -0.9; head.add(sp); });
      [0.85, 0.7, 0.55].forEach((y) => { const sp = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.09, 6), toon(C.hair)); sp.position.set(0, y, -0.22); sp.rotation.x = -1.2; body.add(sp); });
      [-1, 1].forEach((side) => { const wing = new THREE.Mesh(new THREE.CircleGeometry(0.16, 3), new THREE.MeshToonMaterial({ color: 0x5fb3a8, side: THREE.DoubleSide })); wing.position.set(side * 0.2, 0.85, -0.18); wing.rotation.set(0, side * 0.9, side * 0.4); body.add(wing); });
      const snout = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), toon(0x8fdaab)); snout.scale.set(1.25, 0.75, 0.65); snout.position.set(0, 0.19, 0.25); head.add(snout);
      [-1, 1].forEach((side) => { const n = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 6), basic(0x2d5a40)); n.position.set(side * 0.04, 0.22, 0.33); head.add(n); });
      this.mouth.position.set(0, 0.15, 0.33);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.42, 10), toon(C.skin)); tail.position.set(0, 0.45, -0.3); tail.rotation.x = -1.9; body.add(tail); this.tail = tail;
    } else if (this.style === 'curly') {
      // 黑色捲髮：一顆顆小球堆成
      const hairMat = toon(C.hair);
      const curl = new THREE.SphereGeometry(0.075, 10, 8);
      for (let i = 0; i < 34; i++) {
        const th = (i / 34) * Math.PI * 2 * 3.1, ph = 0.15 + (i / 34) * 1.05;   // 從頭頂往外繞
        const r = 0.34;
        const m = new THREE.Mesh(curl, hairMat);
        m.position.set(Math.sin(ph) * Math.cos(th) * r, 0.3 + Math.cos(ph) * r, Math.sin(ph) * Math.sin(th) * r);
        if (m.position.z > 0.12 && m.position.y < 0.5) continue;               // 不擋住臉
        head.add(m);
      }
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.35, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.4), hairMat); cap.position.y = 0.33; cap.rotation.x = -0.2; head.add(cap);
      // 帽 T 的帽子與繩子
      const hood = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 8, 20), toon(0xd35f45)); hood.rotation.x = Math.PI / 2; hood.position.set(0, 0.95, -0.03); body.add(hood);
      [-1, 1].forEach((side) => { const str = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.16, 6), toon(0xffffff)); str.position.set(side * 0.06, 0.84, 0.21); body.add(str); });
    } else if (this.style === 'meq') {
      // 白金色短刺頭
      const hairMat = toon(C.hair);
      // 前面髮際線在眉毛上方，後面蓋到後腦勺
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.355, 28, 18, 0, Math.PI * 2, 0, 1.45), hairMat);
      cap.position.y = 0.3; cap.scale.set(1.09, 1, 1.03); cap.rotation.x = -0.45; head.add(cap);
      const spike = new THREE.ConeGeometry(0.035, 0.1, 6);
      let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 70; i++) {
        const th = rnd() * Math.PI * 2, ph = rnd() * 1.05;              // 頭頂到側邊
        const dir = new THREE.Vector3(Math.sin(ph) * Math.cos(th) * 1.09, Math.cos(ph), Math.sin(ph) * Math.sin(th) * 1.03);
        if (dir.z > 0.55 && dir.y < 0.75) continue;                        // 前額另外做瀏海
        const m = new THREE.Mesh(spike, hairMat);
        m.position.copy(dir).multiplyScalar(0.35).add(new THREE.Vector3(0, 0.31, 0));
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().add(new THREE.Vector3(0, 0.6, 0)).normalize());
        m.scale.setScalar(0.8 + rnd() * 0.6); head.add(m);
      }
      // 短瀏海：一排往下的小尖
      for (let i = -4; i <= 4; i++) {
        const a = i * 0.16;
        const m = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.12, 6), hairMat);
        m.position.set(Math.sin(a) * 0.34, 0.5 - Math.abs(i) * 0.01, Math.cos(a) * 0.29);
        m.rotation.set(Math.PI - 0.5, a, 0); head.add(m);
      }
      // 深色粗直眉
      [-1, 1].forEach((side) => { const b = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.03, 0.02), basic(0x2a1d16)); b.position.set(side * 0.13, 0.41, 0.31); b.rotation.set(-0.15, side * 0.35, side * 0.06); head.add(b); });
      // 耳朵
      [-1, 1].forEach((side) => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), toon(C.skin)); e.scale.set(0.5, 1, 0.8); e.position.set(side * 0.355, 0.29, 0); head.add(e); });
      // 鼻子、嘴唇、鬍渣
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), toon(0xe9b994)); nose.scale.set(1.3, 0.9, 0.8); nose.position.set(0, 0.26, 0.33); head.add(nose);
      this.mouth.material.color.setHex(0xc9786f); this.mouth.scale.set(1.9, 0.45, 0.4); this.mouth.position.set(0, 0.17, 0.315);
      const stub = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.35), new THREE.MeshBasicMaterial({ color: 0x6b5a50, transparent: true, opacity: 0.1 }));
      stub.scale.set(1.2, 1, 1); stub.position.set(0, 0.24, 0.17); head.add(stub);
    } else if (this.style === 'cow') {
      // 黑色斑點
      const spot = toon(0x222222);
      [[0.15, 0.42, 0.25, 0.08], [-0.2, 0.25, 0.2, 0.06], [0.05, 0.55, -0.25, 0.09]].forEach(([x, y, z, r]) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), spot); m.scale.z = 0.35; m.position.set(x, y, z); m.lookAt(x * 3, y, z * 3); head.add(m); });
      [[0.12, 0.78, 0.17, 0.08], [-0.14, 0.62, 0.18, 0.07], [0.1, 0.72, -0.19, 0.09]].forEach(([x, y, z, r]) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), spot); m.scale.z = 0.35; m.position.set(x, y, z); m.lookAt(x * 3, y, z * 3); body.add(m); });
      // 粉紅大鼻子＋鼻孔
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.15, 18, 12), toon(0xf5b5b5)); muzzle.scale.set(1.35, 0.8, 0.6); muzzle.position.set(0, 0.2, 0.27); head.add(muzzle);
      [-1, 1].forEach((side) => { const n = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), basic(0x9b4b5a)); n.scale.y = 1.4; n.position.set(side * 0.06, 0.22, 0.355); head.add(n); });
      this.mouth.position.set(0, 0.13, 0.35);
      // 角、耳朵、鈴鐺、尾巴
      [-1, 1].forEach((side) => {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 10), toon(0xf2e3c0)); horn.position.set(side * 0.22, 0.58, 0); horn.rotation.z = -side * 0.7; head.add(horn);
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), toon(C.skin)); ear.scale.set(1.5, 0.6, 0.6); ear.position.set(side * 0.36, 0.42, 0); ear.rotation.z = side * 0.3; head.add(ear);
      });
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), toon(0xf6c445)); bell.position.set(0, 0.9, 0.22); body.add(bell);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.025, 6, 20), toon(0xd94f4f)); collar.rotation.x = Math.PI / 2; collar.position.y = 0.95; body.add(collar);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6), toon(C.skin)); tail.position.set(0, 0.55, -0.3); tail.rotation.x = 0.5; body.add(tail);
      const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), spot); tuft.position.set(0, -0.15, 0); tail.add(tuft); this.tail = tail;
    }
  }

  /** 寫實頭：橢球頭型＋照片臉＋立體金髮；眨眼用眼皮蓋住，說話時嘴巴張開 */
  _photoHead(C) {
    const head = this.head;
    const F = Object.assign({ cx: 802, cy: 807, hw: 302, ry: 0.434, eyes: [[690, 805], [925, 825]], mouth: [795, 1052], lid: 0xc89c8c }, C.face || {});
    const R = { x: 0.30, y: F.ry, z: 0.36 }, CY = 0.3;
    if (C.limbs) {
      // 頭直接站在火柴腿上：頭底部在腿的頂端，手臂插在頭的兩側偏下
      head.scale.setScalar(1); head.position.y = LIMB.legLen - 0.03 - CY + R.y;
      const cy = head.position.y + CY;
      const L = buildLimbs(this.body, R.x * 0.95, cy - R.y * 0.3, C.limbSkin || LIMB_SKIN);
      this.legs = L.legs; this.arms = L.arms;
      if (C.propeller) this._propHat(0, R, CY);
    } else head.scale.setScalar(1.35);
    const S = 0.30 / F.hw;                                 // 照片像素 → 頭部單位
    const px = (x, y) => ({ x: (x - F.cx) * S, y: (F.cy - y) * S });
    const surf = (x, y, lift = 0.004) => {               // 臉表面上的點
      const k = 1 - (x / R.x) ** 2 - (y / R.y) ** 2;
      return new THREE.Vector3(x, y + CY, R.z * Math.sqrt(Math.max(0, k)) + lift);
    };
    const lam = (o) => new THREE.MeshLambertMaterial(o);
    // 頭型
    const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), lam({ color: C.skin }));
    skull.scale.set(R.x, R.y, R.z); skull.position.y = CY; head.add(skull);
    // 頭髮：前面髮際線高、後面蓋到後腦
    const hairMat = lam({ color: C.hair });
    // 只保留「往後傾的頭頂方向」附近的三角形（不能直接旋轉，橢球轉了會跟頭型對不上）
    const full = new THREE.SphereGeometry(1, 120, 80).toNonIndexed();
    const fp = full.attributes.position, keep = [];
    const pole = new THREE.Vector3(0, Math.cos(0.42), -Math.sin(0.42)), lim = Math.cos(1.68), v = new THREE.Vector3();
    for (let i = 0; i < fp.count; i += 3) {
      v.set(0, 0, 0); for (let j = 0; j < 3; j++) v.add(new THREE.Vector3().fromBufferAttribute(fp, i + j));
      if (v.normalize().dot(pole) > lim) for (let j = 0; j < 3; j++) keep.push(fp.getX(i + j), fp.getY(i + j), fp.getZ(i + j));
    }
    const capGeo = new THREE.BufferGeometry(); capGeo.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3)); capGeo.computeVertexNormals();
    const cap = new THREE.Mesh(capGeo, hairMat);
    const capK = C.buzz ? 1.006 : 1.012;
    cap.scale.set(R.x * capK, R.y * capK, R.z * capK); cap.position.y = CY; head.add(cap);
    const spike = new THREE.ConeGeometry(0.022, 0.07, 5);
    let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 90; i++) {
      const th = rnd() * Math.PI * 2, ph = rnd() * 1.2;
      const d = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
      if (d.z > 0.35) continue;                              // 前面交給照片
      if (C.propeller && d.y > 0.45) continue;              // 帽子蓋住的地方不用頭髮
      if (C.buzz) continue;                                  // 平頭：不加刺
      const m = new THREE.Mesh(spike, hairMat);
      m.position.set(d.x * R.x * 1.03, CY + d.y * R.y * 1.02, d.z * R.z * 1.03);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().add(new THREE.Vector3(0, 0.5, 0)).normalize());
      m.scale.setScalar(0.7 + rnd() * 0.7); head.add(m);
    }
    // 耳朵
    [-1, 1].forEach((side) => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), lam({ color: C.skin })); e.scale.set(0.45, 1.2, 0.8); e.position.set(side * R.x * 0.97, CY - 0.08, -0.01); head.add(e); });
    // 照片臉：前半球，依正面投影貼圖
    const g = new THREE.SphereGeometry(1, 64, 48, 0, Math.PI);
    const pos = g.attributes.position, uv = g.attributes.uv;
    // 側面投影會拉長變形，所以照片在側面淡出，交給頭型和頭髮
    const col = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + 1) / 2, (pos.getY(i) + 1) / 2);
      const k = THREE.MathUtils.smoothstep(pos.getZ(i), 0.22, 0.5);
      col.set([1, 1, 1, k], i * 4);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    const url = this.def.photo || C.photo;
    if (!TEX_CACHE.has(url)) { const tx = new THREE.TextureLoader().load(url); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; tx.userData.cached = true; TEX_CACHE.set(url, tx); }
    const tex = TEX_CACHE.get(url);
    const face = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, color: 0xf4f4f4, vertexColors: true, transparent: true, depthWrite: false }));
    face.scale.set(R.x * 1.024, R.y * 1.024, R.z * 1.024); face.position.y = CY; face.renderOrder = 2; head.add(face);
    // 眼皮（眨眼時才看得到）
    const lidMat = lam({ color: F.lid });
    this.eyes = F.eyes.map(([x, y]) => {
      const p = px(x, y); const lid = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), lidMat);
      lid.position.copy(surf(p.x, p.y, 0.002)); lid.scale.set(0.05, 0.001, 0.02); lid.renderOrder = 3;
      lid.lookAt(lid.position.clone().add(new THREE.Vector3(p.x * 1.5, 0, 0.6)));
      head.add(lid); return lid;
    });
    this.eyeOpen = 0.001; this.eyeClosed = 0.024;
    // 嘴巴（說話時張開）
    const mp = px(F.mouth[0], F.mouth[1]);
    this.mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshBasicMaterial({ color: 0x4a1f1f }));
    this.mouth.position.copy(surf(mp.x, mp.y, 0.003)); this.mouth.scale.set(0.06, 0.001, 0.015); this.mouth.renderOrder = 3; head.add(this.mouth);
    this.mouthClosed = 0.001; this.mouthOpen = 0.028;
  }

  /** 四色拼接的螺旋槳帽（原創造型） */
  _propHat(headY, R, CY) {
    const hat = new THREE.Group(); hat.position.y = headY; this.head.add(hat);
    const baseY = CY + R.y * 0.58, k = Math.sqrt(1 - 0.58 * 0.58);
    const cols = [0xe63946, 0xffd166, 0x118ab2, 0x06d6a0];
    cols.forEach((c, i) => {
      const w = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12, i * Math.PI / 2, Math.PI / 2, 0, Math.PI / 2), toon(c));
      w.scale.set(R.x * k * 1.07, R.y * 0.52, R.z * k * 1.07); w.position.y = baseY; w.rotation.y = -0.4; hat.add(w);
    });
    const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 32), toon(0x1d3557));
    band.scale.set(R.x * k * 1.07, R.z * k * 1.07, 0.6); band.rotation.x = Math.PI / 2; band.position.y = baseY + 0.005; hat.add(band);
    const topY = baseY + R.y * 0.52;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.07, 8), toon(0x9aa0a6)); stem.position.y = topY + 0.03; hat.add(stem);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 10), toon(0xe63946)); knob.position.y = topY + 0.07; hat.add(knob);
    const prop = this.prop = new THREE.Group(); prop.position.y = topY + 0.065; hat.add(prop);
    [0, Math.PI].forEach((a, i) => {
      const blade = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8), toon(i ? 0xffd166 : 0x118ab2));
      blade.scale.set(0.16, 0.012, 0.04); blade.position.set(Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16); blade.rotation.set(0.25 * (i ? -1 : 1), -a, 0); prop.add(blade);
    });
  }

  hop() { this._hopT = 0; }

  update(dt) {
    this.t += dt;
    this._updateMove(dt);
    const t = this.t;
    // 走路擺動／待機呼吸、手臂姿勢
    const sw = animateLimbs(this, dt);
    let bob = this.walking ? Math.abs(Math.sin(t * 11)) * 0.04 : Math.sin(t * 2) * 0.012;
    if (this._hopT != null) { this._hopT += dt; const k = this._hopT / 0.45; bob += k < 1 ? Math.sin(k * Math.PI) * 0.35 : 0; if (k >= 1) this._hopT = null; }
    if (this.C.headOnly) {
      // 只有頭：浮在空中慢慢上下飄，移動時往前傾，用歪頭代替手勢
      const float = 0.45 + Math.sin(t * 2.2) * 0.035 + bob * 1.5;
      this.body.position.y = float * this.body.scale.y;
      const tilt = { point: 0.35, think: -0.3, shrug: 0.25, cheer: Math.sin(t * 8) * 0.2, wave: Math.sin(t * 6) * 0.25 }[this.pose] || 0;
      this.body.rotation.z = damp(this.body.rotation.z, tilt, 8, dt);
      this.body.rotation.x = damp(this.body.rotation.x, this.walking ? 0.25 : 0, 6, dt);
    } else if (this.C.propeller) {
      // 螺旋槳帽：整顆飛在空中，腳垂著晃，移動時往前傾
      this.prop.rotation.y += dt * 28;
      const hover = 0.22 + Math.sin(t * 2.4) * 0.03 + bob * 1.2;
      this.body.position.y = hover * this.body.scale.y;
      this.legs.forEach((l, i) => { l.rotation.x = damp(l.rotation.x, Math.sin(t * 3 + i * 1.7) * 0.18 + (this.walking ? 0.35 : 0), 6, dt); });
      this.body.rotation.x = damp(this.body.rotation.x, this.walking ? 0.22 : 0, 6, dt);
    } else this.body.position.y = bob * this.body.scale.y;
    // 頭看向注視點
    const la = this._lookAngles(this.height * 0.75);
    this.head.rotation.y = damp(this.head.rotation.y, la.yaw * 0.8, 8, dt);
    this.head.rotation.x = damp(this.head.rotation.x, la.pitch * 0.8, 8, dt);
    // 眨眼、說話
    if (t > this.blinkAt) { this.blinkAt = t + 2 + Math.random() * 3; this._blinkT = 0; }
    let eyeS = this.eyeOpen;
    if (this._blinkT != null) { this._blinkT += dt; eyeS = this._blinkT < 0.12 ? (this.eyeClosed || 0.12) : this.eyeOpen; if (this._blinkT > 0.12) this._blinkT = null; }
    this.eyes.forEach((e) => { e.scale.y = eyeS; });
    const open = this.mouthOpen != null
      ? (this.talking ? this.mouthClosed + Math.abs(Math.sin(t * 16)) * this.mouthOpen : this.mouthClosed)
      : (this.talking ? 0.35 + Math.abs(Math.sin(t * 16)) * 0.9 : 0.35);
    this.mouth.scale.y = damp(this.mouth.scale.y, open, 20, dt);
    if (this.tail) this.tail.rotation.x = Math.sin(t * 3) * 0.3;
  }
}

/* ── 匯入的 GLB 模型 ──
 * 設定範例：{ "type":"gltf", "url":"assets/models/me.glb", "scale":1, "rotationY":0,
 *   "clips": { "idle":"Idle", "walk":"Walking", "talk":"Talk", "wave":"Wave", "point":"Point", "hop":"Jump" },
 *   "headBone": "Head" }
 * 對應不到的動作會退回 idle；有 headBone 時頭會轉向閱讀位置。 */
class GltfCharacter extends CharacterBase {
  static async load(def, height) {
    // 同一個模型只下載、解析一次（開場載過，演出時就不會再卡一下）
    if (!GLTF_CACHE.has(def.url)) GLTF_CACHE.set(def.url, new GLTFLoader().loadAsync(def.url));
    let gltf;
    try { gltf = await GLTF_CACHE.get(def.url); } catch (e) { GLTF_CACHE.delete(def.url); throw e; }
    return new GltfCharacter(def, gltf, height);
  }
  constructor(def, gltf, height) {
    super(height);
    this.def = def;
    const model = SkeletonUtils.clone(gltf.scene);
    model.traverse((o) => { o.userData.shared = true; });
    const box = new THREE.Box3().setFromObject(model);
    const h = Math.max(1e-6, box.max.y - box.min.y);
    const k = (height / h) * (def.scale || 1);
    model.scale.setScalar(k);
    model.rotation.y = def.rotationY || 0;
    // body：整個模型的樞紐（只有頭的模型放在頭的中心，方便轉頭、歪頭、飄）
    this.body = new THREE.Group(); this.root.add(this.body);
    this.headOnly = !!def.headOnly;
    this.limbs = !!def.limbs;
    if (this.limbs) {
      // 頭直接插上手腳：rig 用 1.3 單位高的比例，頭放在腿上
      const sS = height / 1.3;
      const rig = new THREE.Group(); rig.scale.setScalar(sS); this.body.add(rig);
      const headH = 0.87 * sS * (def.scale || 1), kk = headH / h;
      model.scale.setScalar(kk);
      const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      model.position.set(-c.x * kk, -c.y * kk, -c.z * kk);
      this.headG = new THREE.Group(); this.headG.position.y = (LIMB.legLen - 0.03) * sS + headH / 2; this.body.add(this.headG);
      this.headG.add(model);
      const halfW = size.x * kk * 0.5 * 0.9;
      const L = buildLimbs(rig, halfW / sS, (this.headG.position.y - headH * 0.2) / sS);
      this.legs = L.legs; this.arms = L.arms;
      model.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => { m.side = THREE.DoubleSide; }); });
      this.baseY = 0;
    } else if (this.headOnly) {
      const c = box.getCenter(new THREE.Vector3());
      model.position.set(-c.x * k, -c.y * k, -c.z * k);
      this.baseY = h * k * 0.5;
      model.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => { m.side = THREE.DoubleSide; }); });
    } else {
      model.position.y = -box.min.y * k; this.baseY = 0;
    }
    if (!this.limbs) this.body.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    this.clips = {};
    const names = Object.assign({ idle: 'idle', walk: 'walk', talk: 'talk', wave: 'wave', point: 'point', hop: 'jump' }, def.clips || {});
    for (const [key, name] of Object.entries(names)) {
      const clip = gltf.animations.find((a) => a.name === name) || gltf.animations.find((a) => a.name.toLowerCase().includes(String(name).toLowerCase()));
      if (clip) this.clips[key] = this.mixer.clipAction(clip);
    }
    if (!this.clips.idle && gltf.animations[0]) this.clips.idle = this.mixer.clipAction(gltf.animations[0]);
    this.headBone = def.headBone ? model.getObjectByName(def.headBone) : null;
    this.headBase = this.headBone ? this.headBone.quaternion.clone() : null;
    this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
    this.active = null;
    this._play('idle');
  }
  _play(key) {
    const a = this.clips[key] || this.clips.idle;
    if (!a || a === this.active) return;
    a.reset().fadeIn(0.25).play();
    if (this.active) this.active.fadeOut(0.25);
    this.active = a;
  }
  hop() { if (this.clips.hop) { this._play('hop'); this._hopUntil = this.t + 0.8; } else this._hopT = 0; }
  update(dt) {
    this.t += dt;
    this._updateMove(dt);
    if (this.limbs || this.headOnly || !Object.keys(this.clips).length) this._procedural(dt);
    let key = this.walking ? 'walk' : (this.talking && this.clips.talk ? 'talk' : (this.pose === 'wave' || this.pose === 'cheer' ? 'wave' : this.pose === 'point' ? 'point' : 'idle'));
    if (this._hopUntil && this.t < this._hopUntil) key = 'hop';
    this._play(key);
    if (this.headBone) this.headBone.quaternion.copy(this.headBase);   // 先還原，動畫有控制頭部時會再覆寫
    this.mixer.update(dt);
    if (this.headBone) {
      const la = this._lookAngles(this.height * 0.85);
      this._e.set(la.pitch * 0.6, la.yaw * 0.6, 0);
      this.headBone.quaternion.multiply(this._q.setFromEuler(this._e));
    }
  }
}

/** 沒有動畫的模型（例如 AI 掃描的大頭）：用程式做飄浮、轉頭、歪頭、跳、說話點頭 */
GltfCharacter.prototype._procedural = function (dt) {
  const t = this.t, b = this.body, H = this.height;
  if (this.limbs) {
    animateLimbs(this, dt);
    let y = this.walking ? Math.abs(Math.sin(t * 11)) * H * 0.025 : Math.sin(t * 2) * H * 0.006;
    if (this._hopT != null) { this._hopT += dt; const k = this._hopT / 0.45; if (k < 1) y += Math.sin(k * Math.PI) * H * 0.25; else this._hopT = null; }
    b.position.y = y;
    const hg = this.headG, la = this._lookAngles(hg.position.y);
    const nod = this.talking ? Math.sin(t * 7) * 0.06 : 0;
    hg.rotation.y = damp(hg.rotation.y, la.yaw * 0.8, 8, dt);
    hg.rotation.x = damp(hg.rotation.x, la.pitch * 0.7 + nod, 8, dt);
    hg.rotation.z = damp(hg.rotation.z, this.pose === 'think' ? -0.2 : 0, 6, dt);
    return;
  }
  let y = this.baseY;
  if (this.headOnly) y += H * (0.28 + Math.sin(t * 2.2) * 0.03);
  if (this.walking) y += Math.abs(Math.sin(t * 9)) * H * 0.04;
  if (this._hopT != null) { this._hopT += dt; const k = this._hopT / 0.45; if (k < 1) y += Math.sin(k * Math.PI) * H * 0.35; else this._hopT = null; }
  if (this.talking) y += Math.abs(Math.sin(t * 14)) * H * 0.015;
  b.position.y = y;
  const la = this._lookAngles(y);
  const tilt = { point: 0.3, think: -0.28, shrug: 0.22, cheer: Math.sin(t * 8) * 0.18, wave: Math.sin(t * 6) * 0.22 }[this.pose] || 0;
  const nod = this.talking ? Math.sin(t * 7) * 0.06 : 0;
  b.rotation.y = damp(b.rotation.y, la.yaw * 0.85, 7, dt);
  b.rotation.x = damp(b.rotation.x, la.pitch * 0.8 + nod + (this.walking ? 0.2 : 0), 7, dt);
  b.rotation.z = damp(b.rotation.z, tilt, 7, dt);
};

/** 依設定建立小人；GLB 載入失敗時改用內建造型 */
export async function createCharacter(def, height = 0.3) {
  if (def && def.type === 'gltf' && def.url) {
    try { return await GltfCharacter.load(def, height); } catch (e) { console.warn('[poster] GLB 載入失敗，改用內建小人', e); }
  }
  return new BuiltinCharacter((def && def.style) || 'cat', height, def);
}

export const BUILTIN_STYLES = Object.keys(STYLES);
