// 介面文字（四種語言）。海報內容與台詞在 poster.config.json，由後台編輯。
export const UI = {
  'zh-TW': {
    introEnter: '進入 AR', introHint: '準備好了！點下方「進入 AR」開始掃描海報', introTitle: '這個網站可以做什麼？', introSkip: '跳過', introReady: '準備好了！',
    intro1: '把手機鏡頭對準海報，小人會出現在海報上閱讀', intro2: '讀到一半，會有突發事件把它打斷',
    intro3: '回來時，高光會圈出剛剛讀到的地方', intro4: '留在原地，小人會把整張海報唸給你聽',
    pickLang: '選擇語言', start: '開始', startHint: '需要使用鏡頭，請允許瀏覽器存取相機',
    aim: '把海報放進框框裡', found: '找到海報了！', aimed: '我對準了',
    loading: '載入中…', camError: '無法開啟鏡頭：{err}', noTarget: '尚未設定海報辨識檔，將以對準模式進行',
    skip: '不用唸了', replay: '再看一次', stop: '停止', lockMode: '對準模式（小人不會跟著海報移動）',
    lost: '海報不見了，動畫會先停在原地', https: '需要用 https 網址開啟才能使用鏡頭'
  },
  en: {
    introEnter: 'Enter AR', introHint: 'All set! Tap “Enter AR” below to scan the poster', introTitle: 'What does this site do?', introSkip: 'Skip', introReady: 'Ready!',
    intro1: 'Point your camera at the poster and a little character reads it', intro2: 'Halfway through, something interrupts it',
    intro3: 'When it comes back, a highlight circles where it was reading', intro4: 'Stay put and it reads the whole poster to you',
    pickLang: 'Choose a language', start: 'Start', startHint: 'Camera access is needed — please allow it',
    aim: 'Fit the poster inside the frame', found: 'Poster found!', aimed: "I'm aimed",
    loading: 'Loading…', camError: 'Cannot open the camera: {err}', noTarget: 'No poster target yet — using aim mode',
    skip: 'Skip reading', replay: 'Watch again', stop: 'Stop', lockMode: 'Aim mode (the character won’t follow the poster)',
    lost: 'Poster lost — the animation stays in place', https: 'Open this page over https to use the camera'
  },
  ja: {
    introEnter: 'AR を開始', introHint: '準備OK！下の「AR を開始」をタップしてポスターを読み取ろう', introTitle: 'このサイトでできること', introSkip: 'スキップ', introReady: '準備OK！',
    intro1: 'カメラをポスターに向けると、キャラがポスターの上で読み始めます', intro2: '途中で、ハプニングに邪魔されます',
    intro3: '戻ってくると、さっき読んでいた場所がハイライトで囲まれます', intro4: 'そのまま待つと、ポスター全体を読み上げます',
    pickLang: '言語を選択', start: 'スタート', startHint: 'カメラを使います。アクセスを許可してください',
    aim: 'ポスターを枠の中に入れてください', found: 'ポスターを見つけた！', aimed: '合わせた',
    loading: '読み込み中…', camError: 'カメラを開けません：{err}', noTarget: 'ポスターの認識ファイルが未設定のため、照準モードで動きます',
    skip: '読み上げをスキップ', replay: 'もう一度見る', stop: '停止', lockMode: '照準モード（キャラはポスターに追従しません）',
    lost: 'ポスターを見失いました。アニメはその場で続きます', https: 'カメラを使うには https で開いてください'
  },
  id: {
    introEnter: 'Masuk AR', introHint: 'Siap! Ketuk “Masuk AR” di bawah untuk memindai poster', introTitle: 'Apa yang bisa dilakukan situs ini?', introSkip: 'Lewati', introReady: 'Siap!',
    intro1: 'Arahkan kamera ke poster, karakter kecil akan membacanya', intro2: 'Di tengah jalan, ada kejadian yang mengganggunya',
    intro3: 'Saat kembali, sorotan melingkari bagian yang tadi dibaca', intro4: 'Tetap di tempat, karakter akan membacakan seluruh poster',
    pickLang: 'Pilih bahasa', start: 'Mulai', startHint: 'Perlu akses kamera, silakan izinkan',
    aim: 'Masukkan poster ke dalam bingkai', found: 'Poster ditemukan!', aimed: 'Sudah pas',
    loading: 'Memuat…', camError: 'Kamera tidak bisa dibuka: {err}', noTarget: 'File target poster belum ada — memakai mode bidik',
    skip: 'Lewati bacaan', replay: 'Tonton lagi', stop: 'Berhenti', lockMode: 'Mode bidik (karakter tidak mengikuti poster)',
    lost: 'Poster hilang — animasi tetap di tempat', https: 'Buka halaman ini lewat https untuk memakai kamera'
  }
};

export function tr(lang, key, vars) {
  const s = (UI[lang] && UI[lang][key]) || UI.en[key] || key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
}
