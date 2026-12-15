// 音效：用 WebAudio 即時合成，不需要音檔
let ctx = null;
export function initSfx() {
  try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch (_) { ctx = null; }
}
function tone(freq, start, dur, type = 'sine', vol = 0.12, slideTo = null) {
  if (!ctx) return;
  const t = ctx.currentTime + start, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.02);
}
function noise(start, dur, vol = 0.05, lp = 1800) {
  if (!ctx) return;
  const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.value = lp; g.gain.value = vol;
  src.connect(f).connect(g).connect(ctx.destination); src.start(ctx.currentTime + start);
}
export function sfx(name) {
  if (!ctx) return;
  switch (name) {
    case 'ring': for (let i = 0; i < 3; i++) { tone(880, i * 0.45, 0.18, 'square', 0.05); tone(660, i * 0.45 + 0.2, 0.18, 'square', 0.05); } break;
    case 'chirp': for (let i = 0; i < 3; i++) tone(2400, i * 0.16, 0.1, 'sine', 0.06, 3400); break;
    case 'whoosh': noise(0, 0.5, 0.06, 2500); break;
    case 'bonk': tone(220, 0, 0.18, 'triangle', 0.15, 120); break;
    case 'meow': tone(700, 0, 0.35, 'sawtooth', 0.04, 450); break;
    case 'alarm': for (let i = 0; i < 6; i++) tone(1320, i * 0.16, 0.08, 'square', 0.05); break;
    case 'rain': noise(0, 1.8, 0.04, 4000); break;
    case 'bounce': tone(160, 0, 0.12, 'sine', 0.2, 80); break;
    case 'kick': tone(120, 0, 0.1, 'sine', 0.25, 60); noise(0, 0.08, 0.05); break;
    case 'ding': tone(1046, 0, 0.5, 'sine', 0.1); tone(1568, 0.12, 0.6, 'sine', 0.08); break;
    case 'pop': tone(500, 0, 0.12, 'sine', 0.1, 900); break;
    case 'sparkle': for (let i = 0; i < 4; i++) tone(1200 + i * 300, i * 0.06, 0.15, 'sine', 0.05); break;
  }
}
