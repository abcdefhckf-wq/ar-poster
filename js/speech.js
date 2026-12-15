// 語音：有錄音檔就播錄音，否則用瀏覽器內建語音合成（TTS）。
// 每次 say() 回傳 Promise，在念完（或被停止）時 resolve。
let voices = [];
let current = null;          // { stop() }
let unlocked = false;

function loadVoices() { try { voices = speechSynthesis.getVoices() || []; } catch (_) { voices = []; } }
if (typeof speechSynthesis !== 'undefined') {
  loadVoices();
  speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', loadVoices);
}

/** iPhone／iPad 必須在使用者點按當下先發出一次聲音，之後才能自動朗讀 */
export function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (_) { /* ignore */ }
  try {
    const a = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=');
    a.play().catch(() => {});
  } catch (_) { /* ignore */ }
}

/** 依語言設定挑選聲音：先找指定名稱，再找同語言，最後找同語系 */
export function pickVoice(tts) {
  if (!voices.length) loadVoices();
  if (!tts) return null;
  const want = (tts.voice || '').toLowerCase();
  if (want) {
    const v = voices.find((x) => x.name.toLowerCase().includes(want) || (x.voiceURI || '').toLowerCase().includes(want));
    if (v) return v;
  }
  const lang = (tts.lang || '').toLowerCase();
  return voices.find((x) => x.lang.toLowerCase().replace('_', '-') === lang)
    || voices.find((x) => x.lang.toLowerCase().startsWith(lang.split('-')[0]))
    || null;
}

export function listVoices() { if (!voices.length) loadVoices(); return voices.slice(); }

export function stopSpeech() {
  if (current) { const c = current; current = null; c.stop(); }
  try { speechSynthesis.cancel(); } catch (_) { /* ignore */ }
}

/**
 * 念一段話
 * @param {string} text   文字（錄音不存在時用 TTS 念）
 * @param {object} opt    { tts: 語言設定, audio: 錄音網址, onStart, onEnd }
 */
export function say(text, opt = {}) {
  stopSpeech();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; if (current && current.token === token) current = null; opt.onEnd && opt.onEnd(); resolve(); };
    const token = {};
    // 保險：最長等待時間（依字數估計），避免某些手機不觸發 onend 卡住流程
    const est = 1500 + (text || '').length * (/[぀-鿿]/.test(text || '') ? 260 : 75);
    const guard = setTimeout(finish, Math.min(60000, est * 1.8));

    if (opt.audio) {
      const a = new Audio(opt.audio);
      current = { token, stop: () => { a.pause(); clearTimeout(guard); finish(); } };
      a.onended = () => { clearTimeout(guard); finish(); };
      a.onerror = () => { clearTimeout(guard); speakTTS(); };   // 錄音讀不到就改用 TTS
      a.play().then(() => opt.onStart && opt.onStart()).catch(() => { clearTimeout(guard); speakTTS(); });
      return;
    }
    speakTTS();

    function speakTTS() {
      if (opt.noTTS) { clearTimeout(guard); finish(); return; }   // 只要真人錄音：讀不到就安靜跳過
      if (!text || typeof speechSynthesis === 'undefined') { clearTimeout(guard); setTimeout(finish, Math.min(4000, est)); return; }
      const u = new SpeechSynthesisUtterance(text);
      const tts = opt.tts || {};
      u.lang = tts.lang || 'zh-TW';
      u.rate = tts.rate || 1;
      u.pitch = tts.pitch || 1;
      const v = pickVoice(tts);
      if (v) u.voice = v;
      u.onstart = () => opt.onStart && opt.onStart();
      // 沒有這個語言的聲音時，有些瀏覽器會立刻結束：至少停留一段時間讓字幕看得完
      const t0 = Date.now(), minMs = Math.min(12000, est * 0.55);
      const soft = () => { clearTimeout(guard); const left = minMs - (Date.now() - t0); if (left > 0) setTimeout(finish, left); else finish(); };
      u.onend = soft;
      u.onerror = soft;
      current = { token, stop: () => { try { speechSynthesis.cancel(); } catch (_) { /* ignore */ } clearTimeout(guard); finish(); } };
      try { speechSynthesis.speak(u); } catch (_) { clearTimeout(guard); setTimeout(finish, est); }
    }
  });
}
