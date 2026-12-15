// 開場：選完語言、鏡頭還在載入時，先簡介網站功能，再讓所有小人一個一個出來打招呼
import * as THREE from 'three';
import { createCharacter, FACE_VIEWER } from './characters.js';
import { line, voiceAudio } from './config.js';
import { say, stopSpeech } from './speech.js';
import { sfx } from './sfx.js';

const GAP = 0.3;                 // 小人之間的距離

/**
 * @param {object} o  config, lang, t(key), box（放小人的元素）
 * @returns {{ done: Promise<void>, skip(): void, dispose(): void }}
 */
export function playIntro({ config, lang, t, box, maxDpr = 2, frameSec = 0 }) {
  let skipped = false, alive = true, resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const finish = () => { if (resolveDone) { resolveDone(); resolveDone = null; } };

  // 小舞台
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(maxDpr, devicePixelRatio));
  box.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8796b0, 2.4));
  const dl = new THREE.DirectionalLight(0xffffff, 1.8); dl.position.set(0.6, 1.2, 1.5); scene.add(dl);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 50);
  const chars = [];
  const resize = () => {
    const w = box.clientWidth || 300, h = box.clientHeight || 200;
    renderer.setSize(w, h); camera.aspect = w / h;
    // 依人數與畫面寬度決定距離，讓所有小人都放得下
    const n = Math.max(1, config.characters.length), span = (n - 1) * GAP + 0.3;
    const fitW = (span / 2 + 0.06) / Math.tan(THREE.MathUtils.degToRad(15)) / camera.aspect;
    camera.position.set(0, 0.24, Math.max(1.1, fitW)); camera.lookAt(0, 0.22, 0);
    camera.updateProjectionMatrix();
  };
  resize(); addEventListener('resize', resize);
  const clock = new THREE.Clock();
  const tweens = new Set();
  const animate = (sec, fn) => new Promise((res) => tweens.add({ t: 0, sec, fn, res }));
  const wait = (sec) => animate(sec, () => {});
  let acc = 0;
  renderer.setAnimationLoop(() => {
    acc += clock.getDelta();
    if (acc < frameSec) return;
    const dt = Math.min(0.1, acc); acc = 0;
    for (const tw of [...tweens]) { tw.t += dt; const k = Math.min(1, tw.t / tw.sec); tw.fn(k); if (k >= 1) { tweens.delete(tw); tw.res(); } }
    chars.forEach((c) => c.update(dt));
    renderer.render(scene, camera);
  });

  (async () => {
    const defs = config.characters;
    const n = defs.length, gap = GAP;
    await wait(0.5);
    for (let i = 0; i < n && !skipped; i++) {
      let ch;
      try { ch = await createCharacter(defs[i], 0.36); } catch (e) { console.warn(e); continue; }
      if (!alive) return;
      ch.root.position.set((i - (n - 1) / 2) * gap, 0, 0);
      ch.face(FACE_VIEWER); ch.root.rotation.y = FACE_VIEWER;
      ch.root.scale.setScalar(0.001);
      scene.add(ch.root); chars.push(ch); resize();
      sfx('pop');
      ch.setPose('wave'); ch.emote('👋', 1.6);
      await animate(0.45, (k) => { const b = 1 + Math.sin(k * Math.PI) * 0.25; ch.root.scale.setScalar(Math.max(0.001, k * b)); });
      ch.root.scale.setScalar(1);
      await wait(0.15);
    }
    if (skipped || !alive) return;
    // 打招呼：同一個聲音的小人一起說，用他們自己的錄音（沒有錄音就用語音合成）
    const lc = config.languages.find((l) => l.code === lang) || config.languages[0];
    const groups = new Map();
    chars.forEach((c) => { const v = (c.def && c.def.voice) || ''; if (!groups.has(v)) groups.set(v, []); groups.get(v).push(c); });
    let ttsDone = false;
    for (const [v, group] of groups) {
      if (skipped || !alive) return;
      const audio = voiceAudio(config, group[0].def, lang, 'lines', 'greet');
      if (!audio && ttsDone) continue;                     // 沒錄音的組只用語音合成說一次
      if (!audio) ttsDone = true;
      const talkers = audio ? group : chars.filter((c) => !voiceAudio(config, c.def, lang, 'lines', 'greet'));
      talkers.forEach((c) => c.talk(true));
      await say(line(config, 'greet', lang), { tts: lc.tts, audio });
      talkers.forEach((c) => { c.talk(false); c.setPose('cheer'); c.hop(); });
    }
    chars.forEach((c) => { c.talk(false); c.setPose('cheer'); });
    if (skipped || !alive) return;
    sfx('ding');
    await wait(0.9);
    finish();
  })();

  return {
    done,
    skip() { skipped = true; stopSpeech(); finish(); },
    dispose() {
      alive = false; stopSpeech();
      renderer.setAnimationLoop(null);
      removeEventListener('resize', resize);
      chars.forEach((c) => c.dispose());
      renderer.dispose(); renderer.domElement.remove();
    }
  };
}
