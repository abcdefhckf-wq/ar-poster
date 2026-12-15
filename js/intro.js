// 開場：選完語言、鏡頭還在載入時，先簡介網站功能，再讓所有小人一個一個出來打招呼
import * as THREE from 'three';
import { createCharacter, FACE_VIEWER } from './characters.js';
import { line, voiceAudio } from './config.js';
import { say, stopSpeech, playClip, stopClip } from './speech.js';
import { sfx } from './sfx.js';

const GAP = 0.3;                 // 小人之間的距離

/**
 * @param {object} o  config, lang, t(key), box（放小人的元素）
 * @returns {{ done: Promise<void>, skip(): void, dispose(): void }}
 */
export function playIntro({ config, lang, t, box, maxDpr = 2, frameSec = 0 }) {
  let skipped = false, alive = true, resolveDone, introAudio = null;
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

  let talkVoice = null;                       // 正在說話的聲音：這個聲音的小人出場時也會跟著動嘴巴
  const setTalk = (v, on) => chars.forEach((c) => { if (((c.def && c.def.voice) || '') === v) c.talk(on); });

  // 小人一個一個彈出來（和聲音同時進行）
  const popAll = (async () => {
    const defs = config.characters, n = defs.length, gap = GAP;
    await wait(0.25);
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
      if (talkVoice !== null && ((ch.def && ch.def.voice) || '') === talkVoice) ch.talk(true);
      await animate(0.4, (k) => { const b = 1 + Math.sin(k * Math.PI) * 0.25; ch.root.scale.setScalar(Math.max(0.001, k * b)); });
      ch.root.scale.setScalar(1);
      await wait(0.1);
    }
  })();

  // 聲音：先「哎嘿」，播完馬上接「大家好」（只播真人錄音，不用語音合成）
  (async () => {
    if (config.introSound) { introAudio = true; await playClip(config.introSound); }
    if (skipped || !alive) return;
    const voices = [];
    config.characters.forEach((d) => { const v = d.voice || ''; if (!voices.includes(v)) voices.push(v); });
    for (const v of voices) {
      if (skipped || !alive) return;
      const def = config.characters.find((d) => (d.voice || '') === v);
      const audio = voiceAudio(config, def, lang, 'lines', 'greet');
      if (!audio) continue;
      talkVoice = v; setTalk(v, true);
      await say(line(config, 'greet', lang), { audio, noTTS: true });
      setTalk(v, false); talkVoice = null;
      chars.forEach((c) => { if (((c.def && c.def.voice) || '') === v) { c.setPose('cheer'); c.hop(); } });
    }
    await popAll;
    if (skipped || !alive) return;
    chars.forEach((c) => { c.talk(false); c.setPose('cheer'); c.hop(); });
    sfx('ding');
    await wait(0.9);
    finish();
  })();

  return {
    done,
    skip() { skipped = true; stopSpeech(); finish(); },
    dispose() {
      alive = false; stopSpeech(); if (introAudio) stopClip();
      renderer.setAnimationLoop(null);
      removeEventListener('resize', resize);
      chars.forEach((c) => c.dispose());
      renderer.dispose(); renderer.domElement.remove();
    }
  };
}
