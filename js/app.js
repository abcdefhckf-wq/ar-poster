// 主程式：選語言 → 開鏡頭（MindAR 影像追蹤）→ 找到海報或按「我對準了」→ 導演開始演出
import * as THREE from 'three';
import { loadConfig, normalizeConfig } from './config.js';
import { tr } from './ui-text.js';
import { unlockAudio, stopSpeech } from './speech.js';
import { initSfx } from './sfx.js';
import { Director } from './director.js';
import { playIntro } from './intro.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const PREVIEW = params.has('preview');
const BUILD = 18;
const MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const MAX_DPR = MOBILE ? 1.5 : 2;          // 手機上 3D 畫面的解析度上限（iPhone 原生 3 倍太吃效能）
const FRAME_SEC = MOBILE ? 1 / 30 : 0;      // 手機上 3D 每秒畫 30 張，把效能留給海報辨識                               // 程式版本：改了 js/css 就加 1，並同步 poster.config.json 的 build
const FRAME_W = 0.72, FRAME_H = 0.6;           // 框框最多占螢幕寬 72%、高 60%

const S = {
  config: null, lang: null,
  engine: null,                 // { scene, camera, renderer, anchor?, container, mindar? }
  stage: null, director: null,
  mode: 'idle',                 // idle | scanning | tracked | lock | preview
  tracking: false, lostAt: 0, everFound: false,
  showState: 'none',            // none | running | done
  lastWorld: new THREE.Matrix4(), hasWorld: false
};

/* ─────────── 介面 ─────────── */
function t(key, vars) { return tr(S.lang || 'zh-TW', key, vars); }
function setStatus(s) { $('status').textContent = s || ''; }
let toastTimer = 0;
function toast(s, ms = 2500) { const el = $('toast'); el.textContent = s; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms); }
function loading(on, text) { $('loading').hidden = !on; if (text) $('loadingText').textContent = text; }
function applyTexts() {
  document.documentElement.lang = S.lang;
  const c = S.config;
  $('title').textContent = (c.title && (c.title[S.lang] || c.title['zh-TW'])) || 'AR Poster';
  document.title = $('title').textContent;
  $('pickLangLabel').textContent = t('pickLang');
  $('startBtn').textContent = t('start');
  $('startHint').textContent = t('startHint');
  $('aimBtn').textContent = t('aimed');
  $('skipBtn').textContent = t('skip');
  $('replayBtn').textContent = t('replay');
  $('loadingText').textContent = t('loading');
}

function buildLangList() {
  const box = $('langList'); box.innerHTML = '';
  for (const L of S.config.languages) {
    const b = document.createElement('button');
    b.textContent = L.label || L.code; b.dataset.code = L.code;
    b.onclick = () => { S.lang = L.code; [...box.children].forEach((x) => x.classList.toggle('on', x === b)); $('startBtn').disabled = false; applyTexts(); try { localStorage.setItem('arposter.lang', L.code); } catch (_) {} };
    box.appendChild(b);
  }
  let want = params.get('lang');
  try { want = want || localStorage.getItem('arposter.lang'); } catch (_) {}
  const nav = (navigator.language || '').toLowerCase();
  const guess = want || (nav.startsWith('zh') ? 'zh-TW' : nav.startsWith('ja') ? 'ja' : nav.startsWith('id') || nav.startsWith('ms') ? 'id' : 'en');
  const btn = [...box.children].find((b) => b.dataset.code === guess) || box.children[0];
  btn && btn.click();
}

/** 框框大小：符合海報比例，寬最多 72% 螢幕、高最多 60% */
function layoutFrame() {
  const W = innerWidth, H = innerHeight, a = S.config.poster.aspect;
  let fw = W * FRAME_W, fh = fw * a;
  if (fh > H * FRAME_H) { fh = H * FRAME_H; fw = fh / a; }
  const f = $('frame');
  f.style.width = fw + 'px'; f.style.height = fh + 'px';
  const pi = $('previewImg'); pi.style.width = fw + 'px'; pi.style.height = fh + 'px';
  return { fw, fh, cx: W / 2, cy: H * 0.46 };
}

/* ─────────── 引擎 ─────────── */
function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8796b0, 2.4));
  const d = new THREE.DirectionalLight(0xffffff, 1.8); d.position.set(0.6, 1.2, 1.5); scene.add(d);
}

async function createMindAREngine() {
  const { MindARThree } = await import('../vendor/mindar/mindar-image-three.prod.js');
  const container = $('ar');
  const mindar = new MindARThree({
    container, imageTargetSrc: S.config.poster.target,
    uiScanning: 'no', uiLoading: 'no', uiError: 'no',
    filterMinCF: 0.0005, filterBeta: 10, missTolerance: 5, warmupTolerance: 3
  });
  const { renderer, scene, camera } = mindar;
  renderer.setPixelRatio(Math.min(MAX_DPR, devicePixelRatio));
  scene.add(camera);
  addLights(scene);
  const anchor = mindar.addAnchor(0);
  anchor.onTargetFound = onFound;
  anchor.onTargetLost = onLost;
  await mindar.start();
  renderer.setSize(container.clientWidth, container.clientHeight);   // 套用上面的解析度上限
  return { scene, camera, renderer, anchor, container, mindar };
}

/** 沒有辨識檔或後台預覽：自己開相機（或顯示海報圖），只用對準模式 */
async function createPlainEngine({ withCamera }) {
  const container = $('ar');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(MAX_DPR, devicePixelRatio));
  renderer.domElement.style.position = 'absolute'; renderer.domElement.style.inset = '0';
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  scene.add(camera); addLights(scene);
  const resize = () => { renderer.setSize(container.clientWidth, container.clientHeight); camera.aspect = container.clientWidth / container.clientHeight; camera.updateProjectionMatrix(); };
  resize(); addEventListener('resize', resize);
  let stream = null;
  if (withCamera) {
    const v = document.createElement('video');
    v.setAttribute('playsinline', ''); v.muted = true; v.autoplay = true;
    Object.assign(v.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover', zIndex: '-1' });
    container.appendChild(v);
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    v.srcObject = stream; await v.play().catch(() => {});
  }
  return { scene, camera, renderer, container, stop: () => stream && stream.getTracks().forEach((tk) => tk.stop()) };
}

/* ─────────── 舞台位置：貼在海報上／鎖在框框裡 ─────────── */
function placeInFrame() {
  const { camera, container } = S.engine;
  const fr = layoutFrame();
  const ch = container.clientHeight, cw = container.clientWidth;
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const d = ch / (2 * tanHalf * fr.fw);           // 讓舞台寬 1 剛好等於框框寬
  const pxPerUnit = fr.fw;                         // 在距離 d 處，1 單位 = fw 像素
  // MindAR 的世界單位是海報像素（近裁切面約 10），所以整個舞台放大 K 倍、放遠 K 倍，畫面上大小不變
  const K = Math.max(1, (camera.near * 100) / d);
  camera.add(S.stage);
  S.stage.position.set(K * (fr.cx - cw / 2) / pxPerUnit, -K * (fr.cy - ch / 2) / pxPerUnit, -K * d);
  S.stage.quaternion.identity(); S.stage.scale.setScalar(K);
}
function placeOnPoster() {
  S.engine.anchor.group.add(S.stage);
  S.stage.position.set(0, 0, 0); S.stage.quaternion.identity(); S.stage.scale.setScalar(1);
}
/** 海報暫時不見：舞台停在畫面上最後的位置 */
function stickToScreen() {
  const cam = S.engine.camera;
  cam.updateMatrixWorld();
  cam.add(S.stage);
  const m = new THREE.Matrix4().copy(cam.matrixWorld).invert().multiply(S.lastWorld);
  m.decompose(S.stage.position, S.stage.quaternion, S.stage.scale);
}

/* ─────────── 追蹤事件 ─────────── */
function onFound() {
  if (S.introActive) { S.tracking = true; return; }        // 開場畫面還在：等使用者進入 AR 再開始
  S.tracking = true; S.everFound = true;
  $('frame').classList.add('found');
  if (S.mode === 'scanning' || S.mode === 'lock' || S.mode === 'tracked') {
    const wasAway = S.lostAt && performance.now() - S.lostAt > 3000;
    S.mode = 'tracked';
    placeOnPoster();
    $('frame').classList.add('hide'); $('aimBtn').hidden = true;
    setStatus('');
    if (S.showState === 'none') { toast(t('found'), 1200); startShow(true); }
    else if (S.showState === 'done' && wasAway) startShow(true);     // 新的人來看：自動再演一次
  }
}
function onLost() {
  S.tracking = false; S.lostAt = performance.now();
  if (S.introActive) return;
  $('frame').classList.remove('found');
  if (S.mode === 'tracked' && S.hasWorld) {
    stickToScreen();
    clearTimeout(S.lostToast);
    S.lostToast = setTimeout(() => { if (!S.tracking && S.showState === 'running') toast(t('lost')); }, 1500);
  }
}
function isPresent() {
  if (document.hidden) return false;
  if (S.mode === 'preview' || S.mode === 'lock') return true;
  return S.tracking || performance.now() - S.lostAt < 2500;
}

/* ─────────── 演出 ─────────── */
function startShow(tracked) {
  S.showState = 'running';
  $('replayBtn').hidden = true; $('skipBtn').hidden = true;
  if (!S.director) {
    S.director = new Director({
      stage: S.stage, config: S.config, lang: S.lang, tracked, isPresent,
      ui: {
        subtitle: (text, who) => {
          const el = $('sub');
          if (!text) { el.hidden = true; return; }
          $('subWho').textContent = who === 'poster' ? '📖' : '💬';
          $('subText').textContent = text;
          el.classList.toggle('poster', who === 'poster'); el.hidden = false; el.scrollTop = 0;
        },
        phase: (p) => {
          $('skipBtn').hidden = !p.startsWith('readAll');
          window.__phase = p;
          if (PREVIEW) parent.postMessage({ type: 'arposter:phase', phase: p }, '*');
        },
        done: () => {
          S.showState = 'done'; $('skipBtn').hidden = true; $('replayBtn').hidden = false;
          setTimeout(() => { if (S.showState === 'done') $('sub').hidden = true; }, 2500);
        }
      }
    });
  }
  S.director.tracked = tracked;
  S.director.lang = S.lang;
  S.director.run();
}

/* ─────────── 啟動 ─────────── */
async function startAR() {
  unlockAudio(); initSfx();
  $('langScreen').hidden = true; $('arScreen').hidden = false;
  layoutFrame();
  $('frame').classList.add('pulse');
  S.stage = new THREE.Group(); S.stage.name = 'stage';
  // 開場：簡介網站＋所有小人打招呼；鏡頭同時在背景載入，載好後等使用者點「進入 AR」
  let intro = null, enterP = null;
  if (!PREVIEW) {
    S.introActive = true;
    $('introTitle').textContent = t('introTitle');
    $('introList').innerHTML = '';
    ['intro1', 'intro2', 'intro3', 'intro4'].forEach((k, i) => {
      const li = document.createElement('li'); li.textContent = t(k); $('introList').appendChild(li);
      setTimeout(() => li.classList.add('on'), 250 + i * 450);
    });
    $('introEnter').textContent = t('introEnter'); $('introEnter').disabled = true;
    $('introState').textContent = t('loading'); $('introState').classList.remove('ready');
    $('introScreen').classList.remove('out'); $('introScreen').hidden = false;
    intro = playIntro({ config: S.config, lang: S.lang, t, box: $('introStage'), maxDpr: MAX_DPR, frameSec: MOBILE ? 1 / 30 : 0 });
    enterP = new Promise((res) => { $('introEnter').onclick = () => { unlockAudio(); res(); }; });
  } else loading(true, t('loading'));
  try {
    if (PREVIEW) {
      document.body.classList.add('preview');
      S.engine = await createPlainEngine({ withCamera: false });
      const img = $('previewImg'); img.src = S.config.poster.image; img.hidden = false;
      S.mode = 'preview';
      $('aimBtn').hidden = true; $('frame').classList.remove('pulse');
      placeInFrame();
    } else if (S.config.poster.target) {
      S.engine = await createMindAREngine();
      S.mode = 'scanning';
      setStatus(t('aim'));
    } else {
      S.engine = await createPlainEngine({ withCamera: true });
      S.mode = 'scanning';
      toast(t('noTarget'), 4000);
      setStatus(t('aim'));
    }
  } catch (e) {
    console.error(e);
    loading(false);
    if (intro) { intro.dispose(); $('introScreen').hidden = true; S.introActive = false; }
    setStatus(t('camError', { err: (e && (e.name || e.message)) || e }));
    return;
  }
  loading(false);
  if (intro) {
    // 載好了：提示使用者點按鈕進入 AR
    $('introEnter').disabled = false;
    $('introState').textContent = t('introHint'); $('introState').classList.add('ready');
    await enterP;
    intro.skip(); intro.dispose();
    $('introScreen').classList.add('out');
    setTimeout(() => { $('introScreen').hidden = true; }, 500);
    S.introActive = false;
    if (S.tracking) { S.tracking = false; onFound(); }       // 開場時就已經對到海報
  }
  const clock = new THREE.Clock();
  const { renderer, scene, camera } = S.engine;
  let acc = 0;
  renderer.setAnimationLoop(() => {
    acc += clock.getDelta();
    if (acc < FRAME_SEC) return;                // 手機：30fps
    const dt = Math.min(acc, 0.1); acc = 0;
    if (S.director) S.director.update(dt);
    scene.updateMatrixWorld();
    if (S.mode === 'tracked' && S.tracking && S.stage.parent === (S.engine.anchor && S.engine.anchor.group)) { S.lastWorld.copy(S.stage.matrixWorld); S.hasWorld = true; }
    renderer.render(scene, camera);
  });
  if (PREVIEW) {
    // 瀏覽器規定要先在這個畫面點一下才能發聲；還沒點過就先顯示播放鍵
    const active = !navigator.userActivation || navigator.userActivation.hasBeenActive || params.has('autoplay');
    if (active) startShow(params.get('coarse') !== '1');
    else { $('replayBtn').textContent = '▶'; $('replayBtn').hidden = false; }
  }
}

function aimPressed() {
  unlockAudio(); initSfx();
  if (S.mode !== 'scanning' && S.mode !== 'lock') return;
  S.mode = 'lock';
  placeInFrame();
  $('frame').classList.remove('pulse'); $('frame').classList.add('hide');
  $('aimBtn').hidden = true; setStatus('');
  toast(t('lockMode'), 2500);
  startShow(false);
}

function exitAR() {
  if (S.director) { S.director.stop(); S.director = null; }
  stopSpeech();
  const e = S.engine;
  if (e) {
    e.renderer.setAnimationLoop(null);
    try { e.mindar ? e.mindar.stop() : e.stop && e.stop(); } catch (_) {}
    e.renderer.dispose();
    $('ar').innerHTML = '';
  }
  S.engine = null; S.mode = 'idle'; S.showState = 'none'; S.tracking = false; S.everFound = false; S.hasWorld = false; S.lostAt = 0;
  ['sub', 'skipBtn', 'replayBtn', 'toast'].forEach((id) => { $(id).hidden = true; });
  $('aimBtn').hidden = false; $('frame').className = 'frame'; setStatus('');
  $('arScreen').hidden = true; $('langScreen').hidden = false;
}

async function main() {
  try {
    S.config = await loadConfig('poster.config.json');
    // 設定比這版程式新（手機快取了舊網頁）：換個網址重新載入，拿到最新的程式
    const need = +S.config.build || 0;
    if (need > BUILD && !PREVIEW) {
      let tried = '';
      try { tried = sessionStorage.getItem('arposter.reload') || ''; } catch (_) {}
      if (tried !== String(need)) {
        try { sessionStorage.setItem('arposter.reload', String(need)); } catch (_) {}
        const u = new URL(location.href); u.searchParams.set('b', need); location.replace(u.toString());
        return;
      }
    }
  } catch (e) {
    document.body.innerHTML = '<p style="padding:24px">poster.config.json 讀取失敗：' + e.message + '</p>';
    return;
  }
  // 後台預覽：由 admin.html 傳設定過來
  addEventListener('message', (ev) => {
    const d = ev.data || {};
    if (d.type === 'arposter:config') {
      S.config = normalizeConfig(JSON.parse(JSON.stringify(d.config)));
      if (d.lang) S.lang = d.lang;
      if (S.engine) {
        if (S.director) { S.director.stop(); S.director = null; }
        S.stage.removeFromParent(); S.stage = new THREE.Group();
        $('previewImg').src = S.config.poster.image;
        placeInFrame();
        startShow(d.coarse ? false : true);
      } else { buildLangList(); applyTexts(); }
    } else if (d.type === 'arposter:replay' && S.engine) {
      if (d.lang) S.lang = d.lang;
      startShow(d.coarse ? false : true);
    }
  });
  buildLangList();
  applyTexts();
  const secure = isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
  if (!secure && !PREVIEW) { $('httpsWarn').textContent = t('https'); $('httpsWarn').hidden = false; }
  $('startBtn').onclick = startAR;
  $('aimBtn').onclick = aimPressed;
  $('skipBtn').onclick = () => S.director && S.director.skipReading();
  $('replayBtn').onclick = () => { unlockAudio(); startShow(S.mode === 'tracked' || S.mode === 'preview'); };
  $('exitBtn').onclick = exitAR;
  addEventListener('resize', () => { if (S.engine) { layoutFrame(); if (S.mode === 'lock' || S.mode === 'preview') placeInFrame(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopSpeech(); });
  if (PREVIEW) { if (S.lang) startAR(); }
  window.__S = S;
}
main();
