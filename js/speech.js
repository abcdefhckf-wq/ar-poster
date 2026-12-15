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

/* iPhone／iPad（Safari）只允許「被使用者點按解鎖過」的播放器自動播放。
 * 所以只用兩個共用的播放器（台詞一個、音效一個），每次點按都先解鎖，之後換音檔重複使用；
 * 每句都開新的播放器會被 iOS 擋掉，以前就是因此退回 AI 語音。 */
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const players = {};
function player(name) {
  if (!players[name] && typeof Audio !== 'undefined') {
    const a = new Audio(); a.preload = 'auto'; a.setAttribute('playsinline', ''); players[name] = a;
  }
  return players[name];
}

/** 在使用者點按的當下呼叫：解鎖語音合成和兩個播放器（可以重複呼叫） */
export function unlockAudio() {
  if (!unlocked) {
    unlocked = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (_) { /* ignore */ }
  }
  for (const name of ['voice', 'fx']) {
    const a = player(name);
    if (!a || !a.paused) continue;                    // 正在播的不要打斷
    try { a.src = SILENT; a.play().catch(() => {}); } catch (_) { /* ignore */ }
  }
}

/** 播一個短音效（例如開場的「哎嘿」），不影響台詞 */
export function playClip(url) {
  const a = player('fx'); if (!a || !url) return Promise.resolve();
  return new Promise((res) => {
    const done = () => { clearTimeout(guard); a.onended = a.onerror = null; res(); };
    const guard = setTimeout(done, 4000);
    a.onended = done; a.onerror = done;
    try { a.pause(); a.src = url; a.currentTime = 0; a.play().catch(done); } catch (_) { done(); }
  });
}
export function stopClip() { const a = players.fx; if (a) try { a.pause(); } catch (_) { /* ignore */ } }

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
      // 有錄音就只播錄音：播不出來也不改用 AI 語音，字幕照樣停留一段時間
      const a = player('voice');
      const quiet = () => { clearTimeout(guard); setTimeout(finish, Math.min(8000, est * 0.6)); };
      if (!a) { quiet(); return; }
      current = { token, stop: () => { a.pause(); clearTimeout(guard); finish(); } };
      a.onended = () => { if (current && current.token === token) { clearTimeout(guard); finish(); } };
      a.onerror = () => { if (current && current.token === token) quiet(); };
      try { a.pause(); a.src = opt.audio; a.currentTime = 0; } catch (_) { /* ignore */ }
      a.play().then(() => opt.onStart && opt.onStart()).catch(() => { if (current && current.token === token) quiet(); });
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
