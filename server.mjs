// PageScribe — turn photographed pages (handwritten notebooks, old manuscripts, printed
// historical books, letters, ledgers…) into a transcript that invited people can correct
// in the browser, page by page, next to the photo.
//
// - Google sign-in; only e-mails on the allow-list (data/allowed.txt + ADMIN_EMAILS) can enter.
// - Every correction is saved to data/text.json and appended to data/history.jsonl.
// - A companion Android app uploads page photos after a one-time pairing code.
// - Export: plain text, EPUB, PDF of the page photos, and a print view for a text PDF.
// No external packages: node:http + node:crypto + node:fs + node:zlib.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ---------- configuration (see .env.example) ----------
const env = process.env;
const PORT = Number(env.PORT || 5160);
const HOST = env.HOST || '127.0.0.1';
const BASE = (env.BASE_PATH ?? '/scribe').replace(/\/+$/, ''); // '' = serve at the site root
const APP_DIR = env.APP_DIR || path.dirname(new URL(import.meta.url).pathname);
const CONTENT = path.resolve(env.CONTENT_DIR || path.join(APP_DIR, 'content'));
const DATA = path.resolve(env.DATA_DIR || path.join(APP_DIR, 'data'));
const PHOTOS = path.resolve(env.PHOTO_DIR || path.join(DATA, 'photos')); // uploads from the phone app
const CLIENT_ID = env.GOOGLE_CLIENT_ID || '';
const ORIGIN = (env.PUBLIC_ORIGIN || `http://localhost:${PORT}`).replace(/\/+$/, '');
const ADMINS = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const LOCAL_DEV = env.LOCAL_DEV === '1'; // local testing only: no sign-in, you are admin
const TITLE = env.SITE_TITLE || 'PageScribe';
const SUBTITLE = env.SITE_SUBTITLE || '';
const AUTHOR = env.WORK_AUTHOR || ''; // author of the transcribed work, used in EPUB/PDF metadata
const LANG = env.UI_LANG === 'tr' ? 'tr' : 'en';
const TEXT_LANG = env.TEXT_LANG || LANG; // language of the transcribed text (EPUB metadata)
const TZ = env.TIME_ZONE || 'UTC';
const PHOTO_COPY_NOTE = env.PHOTO_COPY_NOTE || ''; // optional, e.g. "Photos are copied to Google Drive every 3 minutes."
const SESSION_SEC = 30 * 24 * 3600;
const COOKIE = 'scribe_session';
const SECURE = ORIGIN.startsWith('https://') ? '; Secure' : '';
const COOKIE_PATH = BASE || '/';

if (LOCAL_DEV && !['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  console.error('LOCAL_DEV=1 disables sign-in; refusing to listen on a non-loopback HOST.');
  process.exit(1);
}
if (!LOCAL_DEV && !CLIENT_ID) console.warn('GOOGLE_CLIENT_ID is not set: nobody will be able to sign in.');

fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(PHOTOS, { recursive: true });
const secretFile = path.join(DATA, 'secret');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(secretFile, 'utf8').trim();

// ---------- interface text ----------
const STR = {
  en: {
    illegible: 'illegible', illegibleMarker: 'illegible', unsure: 'Not sure about this reading',
    pages: n => `${n} pages`, page: 'Page', of: 'of', signOut: 'Sign out', people: 'People', phone: 'Phone', export: 'Export',
    howTo: `Spelling is kept as in the original.<br>
<span class="sup">Yellow underlined</span> words: readings we are not sure about. <span class="yok">illegible</span>: places that could not be read from the photo.<br>
Click the photo on the left to open it full size.<br>
<b>To correct:</b> click on the text and type. Changes are saved to the server automatically; everyone sees them. If a yellow word is right, <b>double-click</b> it to clear the mark. Clicking a red "illegible" selects it, so whatever you type replaces it.`,
    blurry: 'The photo is blurry — this page should be photographed again. What could be read:',
    openPhoto: 'Open the photo full size', pageAlt: n => `Page ${n}`, cover: 'Cover',
    toggleTop: 'Show / hide the information section', prev: 'Previous page (←)', next: 'Next page (→)', pageNo: 'Page number',
    remaining: (a, b) => `Left: ${a} yellow · ${b} red`, remainingLong: (a, b) => `Left: ${a} yellow (unsure) · ${b} red (illegible)`,
    hasMarks: 'This page has unsure words',
    saving: 'Saving…', saved: 'Saved ✓', notSaved: m => `Could not save! (${m}) Check your internet connection.`,
    privateArea: 'This area is private. Only invited Google accounts can enter.', signInFailed: 'Could not sign in.', connError: 'Connection error.',
    tooMany: 'Too many attempts, please wait a little.', googleFailed: 'Could not verify the Google identity.', notInvited: e => `${e} is not invited to this area.`,
    sessionLost: 'Your session has ended; reload the page and sign in again.', notFound: 'Not found', pageNotFound: 'Page not found', forbidden: 'Forbidden',
    back: '← Back to the text', paraNotFound: 'paragraph not found', serverError: 'server error',
    // phone page
    captureApp: 'Capture app',
    phoneIntro: 'Page photos taken with the phone app arrive here.',
    activeVolume: n => `Volume being photographed now: ${n}`,
    volumeHelp: 'Every photo from the phone is saved under this volume. When you move on to the next notebook or book, change it here and set the page number in the app back to 1.',
    changeVolume: 'Change volume',
    volumeStats: (a, b, c) => `<b>Photos in this volume:</b> ${a} · <b>different pages:</b> ${b} · <b>highest page no:</b> ${c}`,
    step1: '1. Download the app', downloadApk: 'Download the capture app (APK)',
    unknownSources: 'If the phone warns about "unknown sources", allow this source and install.', noApk: 'No APK yet: build it with android/build.sh (see the README).',
    step2: '2. Pair the phone', enterCode: 'Type this code into the app (valid for 15 minutes, works once). The server address is:',
    newCode: 'Create a new pairing code', paired: 'Paired phones', pairedAt: 'paired', lastPhoto: 'last photo',
    unpair: 'Disconnect', noPhones: 'No phone paired yet.',
    codeWrong: 'The code is wrong or has expired. Create a new code on the site.', phoneUnpaired: 'This phone has been disconnected. Pair it again.',
    missingInfo: 'missing information', tooBig: 'file too large', notJpeg: 'not a JPEG',
    // people page
    whoCanEnter: 'People who can enter', peopleHelp: 'Only these Google e-mail addresses can sign in and correct the text. Admins:',
    remove: 'Remove', add: 'Add', allowedHeader: '# Google e-mail addresses allowed to enter (one per line)',
    // export page
    exportTitle: 'Export', exportIntro: 'Download the current, corrected text. Nothing is changed on the server.',
    txt: 'Plain text (.txt)', txtHelp: 'The transcript in its source format, with the markers. Good for backups and for re-importing.',
    epub: 'E-book (.epub)', epubHelp: 'For e-readers and phone book apps. One section per page.',
    pdfPhotos: 'PDF of the page photos', pdfPhotosHelp: 'A PDF made of the photographed pages, one photo per page.',
    pdfText: 'PDF of the text (print view)', pdfTextHelp: 'Opens a print-ready page. In the print dialog choose “Save as PDF”.',
    optMarks: 'Unsure / illegible markers', optMarksKeep: 'Keep them visible', optMarksClean: 'Remove them (clean text)',
    optImages: 'Page photos', optImagesNone: 'Text only', optImagesWith: 'Photo with each page',
    optPageNos: 'Show page numbers', optRange: 'Pages', optRangeAll: 'all', optRangeHelp: 'e.g. 1-20 or 5,8,12-14 (by order on the site)',
    download: 'Download', open: 'Open', printNow: 'Print / Save as PDF', noPhotos: 'There are no page photos to put in a PDF.',
    contents: 'Contents', illegibleShort: '[…]',
    // AI transcription (bring your own key)
    transcribe: 'Transcribe', aiSettings: 'AI settings', aiTitle: 'AI transcription',
    aiIntro: 'PageScribe can send page photos to an AI service you choose, with <b>your own API key</b>. Each page is one request, billed by that service to your account. Nothing is sent until you press a Transcribe button.',
    aiProvider: 'Service', aiModel: 'Model', aiModelHelp: 'Any model of this service that can read images. “Save and test” fills in the list.',
    aiKey: 'API key', aiKeySaved: k => `A key is saved (${k}). Leave empty to keep it.`, aiKeyEnv: 'The key comes from the AI_API_KEY environment variable.',
    aiKeyStored: 'Stored only on this server (data/ai.json, readable by the server alone) and sent only to the service above.',
    aiBase: 'Base URL', aiBaseHelp: 'Only for “Other”: the address of an OpenAI-compatible API, e.g. http://127.0.0.1:11434/v1 for a local model.',
    aiNotes: 'Extra instructions for the model (optional)', aiNotesHelp: 'e.g. “Turkish notebooks from the 1960s; keep the old spellings.”',
    aiSave: 'Save', aiTest: 'Save and test the key', aiRemoveKey: 'Remove the key',
    aiTestOk: n => `The key works: ${n} models available.`, aiTestFail: m => `Test failed: ${m}`,
    aiNoKey: 'No API key yet. Add one in the AI settings first.', aiUsing: (p, m) => `Service: <b>${p}</b> · model: <b>${m}</b>`,
    aiNoModel: 'Choose a model in the AI settings first.', aiDeclined: 'the model declined this page', aiEmpty: 'empty answer',
    trIntro: 'Pages with a photo, by volume. A page that already has text is changed only with “Transcribe again”; the old text stays in the history.',
    trAll: n => `Transcribe the ${n} pages without text`, trAllConfirm: n => `Send ${n} photos to the AI service? Each one is billed to your account.`,
    trOne: 'Transcribe', trAgain: 'Transcribe again', trAgainConfirm: 'Replace the text of this page with a new AI reading? The old text stays in the history.',
    trQueued: 'in the queue', trWorking: 'reading…', trDone: 'has text', trNone: 'no text yet', trError: m => `error: ${m}`,
    trNoPhotos: 'No page photos yet. Pair the phone app on the Phone page, or put photos in content/pages/.', trVolume: n => `Volume ${n}`,
    trQueue: n => `${n} pages waiting`, trClear: 'Clear the errors', trOpen: 'open',
  },
  tr: {
    illegible: 'okunamadı', illegibleMarker: 'okunamadı', unsure: 'Emin değilim',
    pages: n => `${n} sayfa`, page: 'Sayfa', of: '/', signOut: 'Çıkış', people: 'Kişiler', phone: 'Telefon', export: 'Dışa aktar',
    howTo: `Yazım yanlışları asıldaki gibi bırakıldı.<br>
<span class="sup">Sarı altı çizili</span> kelimeler: emin olunmayan okumalar. <span class="yok">okunamadı</span>: fotoğraftan çözülemeyen yerler.<br>
Soldaki fotoğrafa tıklarsan büyük açılır.<br>
<b>Düzeltmek için:</b> yazının üstüne tıkla, yaz. Düzeltme kendiliğinden sunucuya kaydolur; başka cihazdan açan da görür. Sarı kelime doğruysa <b>çift tıkla</b>, sarısı gider. Kırmızı "okunamadı"ya tıklayınca seçilir, yazdığın onun yerine geçer.`,
    blurry: 'Fotoğraf bulanık — bu sayfa yeniden çekilmeli. Okunabilen kadarı:',
    openPhoto: 'Fotoğrafı büyük aç', pageAlt: n => `Sayfa ${n}`, cover: 'Kapak',
    toggleTop: 'Üstteki bilgi bölümünü aç / kapat', prev: 'Önceki sayfa (←)', next: 'Sonraki sayfa (→)', pageNo: 'Sayfa numarası',
    remaining: (a, b) => `Kalan: ${a} sarı · ${b} kırmızı`, remainingLong: (a, b) => `Kalan: ${a} sarı (emin olunmayan) · ${b} kırmızı (okunamadı)`,
    hasMarks: 'Bu sayfada sarı işaretli kelime var',
    saving: 'Kaydediliyor…', saved: 'Kaydedildi ✓', notSaved: m => `Kaydedilemedi! (${m}) İnternet bağlantısını kontrol edin.`,
    privateArea: 'Bu alan özeldir. Yalnız davet edilen Google hesapları girebilir.', signInFailed: 'Giriş yapılamadı.', connError: 'Bağlantı hatası.',
    tooMany: 'Çok fazla deneme, biraz bekleyin.', googleFailed: 'Google kimliği doğrulanamadı.', notInvited: e => `${e} bu alana davetli değil.`,
    sessionLost: 'Oturum düştü, sayfayı yenileyip tekrar giriş yapın.', notFound: 'Bulunamadı', pageNotFound: 'Sayfa bulunamadı', forbidden: 'Yasak',
    back: '← Metne dön', paraNotFound: 'paragraf bulunamadı', serverError: 'sunucu hatası',
    captureApp: 'Çekim uygulaması',
    phoneIntro: 'Telefondaki uygulamayla çekilen sayfa fotoğrafları buraya gelir.',
    activeVolume: n => `Şu an çekilen cilt: ${n}`,
    volumeHelp: 'Telefondan gelen her fotoğraf bu cilde kaydedilir. Sonraki deftere ya da kitaba geçince burada değiştirin; uygulamada sayfa numarasını da 1 yapın.',
    changeVolume: 'Cildi değiştir',
    volumeStats: (a, b, c) => `<b>Bu ciltte gelen fotoğraf:</b> ${a} · <b>farklı sayfa:</b> ${b} · <b>en büyük sayfa no:</b> ${c}`,
    step1: '1. Uygulamayı indir', downloadApk: 'Çekim uygulamasını indir (APK)',
    unknownSources: 'Telefon "bilinmeyen kaynak" uyarısı verirse "Bu kaynaktan izin ver" deyip kurun.', noApk: 'APK henüz yok: android/build.sh ile derleyin (README’ye bakın).',
    step2: '2. Telefonu bağla', enterCode: 'Uygulamada bu kodu yazın (15 dakika geçerli, bir kez kullanılır). Sunucu adresi:',
    newCode: 'Yeni bağlantı kodu üret', paired: 'Bağlı telefonlar', pairedAt: 'bağlandı', lastPhoto: 'son fotoğraf',
    unpair: 'Bağlantıyı kes', noPhones: 'Henüz bağlı telefon yok.',
    codeWrong: 'Kod yanlış ya da süresi dolmuş. Sitede yeni kod üretin.', phoneUnpaired: 'Telefonun bağlantısı kesilmiş. Yeniden bağlayın.',
    missingInfo: 'eksik bilgi', tooBig: 'dosya çok büyük', notJpeg: 'JPEG değil',
    whoCanEnter: 'Girebilen kişiler', peopleHelp: 'Yalnız bu Google e-postaları girip düzeltebilir. Yöneticiler:',
    remove: 'Çıkar', add: 'Ekle', allowedHeader: '# Girebilecek Google e-postaları (satır başına bir)',
    exportTitle: 'Dışa aktar', exportIntro: 'Güncel, düzeltilmiş metni indirin. Sunucuda hiçbir şey değişmez.',
    txt: 'Düz metin (.txt)', txtHelp: 'Döküm kendi biçiminde, işaretleriyle. Yedek ve yeniden içe aktarma için.',
    epub: 'E-kitap (.epub)', epubHelp: 'E-kitap okuyucular ve telefondaki kitap uygulamaları için. Her sayfa bir bölüm.',
    pdfPhotos: 'Sayfa fotoğraflarından PDF', pdfPhotosHelp: 'Çekilen sayfalardan oluşan PDF, her sayfada bir fotoğraf.',
    pdfText: 'Metinden PDF (yazdırma görünümü)', pdfTextHelp: 'Yazdırmaya hazır bir sayfa açar. Yazdırma penceresinde “PDF olarak kaydet”i seçin.',
    optMarks: 'Emin olunmayan / okunamayan işaretleri', optMarksKeep: 'Görünsün', optMarksClean: 'Kaldırılsın (temiz metin)',
    optImages: 'Sayfa fotoğrafları', optImagesNone: 'Yalnız metin', optImagesWith: 'Her sayfayla birlikte fotoğraf',
    optPageNos: 'Sayfa numaraları görünsün', optRange: 'Sayfalar', optRangeAll: 'hepsi', optRangeHelp: 'ör. 1-20 ya da 5,8,12-14 (sitedeki sıraya göre)',
    download: 'İndir', open: 'Aç', printNow: 'Yazdır / PDF olarak kaydet', noPhotos: 'PDF yapılacak sayfa fotoğrafı yok.',
    contents: 'İçindekiler', illegibleShort: '[…]',
    transcribe: 'Yazıya dök', aiSettings: 'YZ ayarları', aiTitle: 'Yapay zekâyla yazıya dökme',
    aiIntro: 'PageScribe sayfa fotoğraflarını seçtiğiniz yapay zekâ servisine <b>kendi API anahtarınızla</b> gönderebilir. Her sayfa bir istektir; ücretini servis sizin hesabınızdan alır. Siz “Yazıya dök” düğmesine basmadan hiçbir şey gönderilmez.',
    aiProvider: 'Servis', aiModel: 'Model', aiModelHelp: 'Bu servisin görsel okuyabilen herhangi bir modeli. “Kaydet ve dene” listeyi doldurur.',
    aiKey: 'API anahtarı', aiKeySaved: k => `Kayıtlı bir anahtar var (${k}). Boş bırakırsanız o kalır.`, aiKeyEnv: 'Anahtar AI_API_KEY ortam değişkeninden geliyor.',
    aiKeyStored: 'Yalnız bu sunucuda saklanır (data/ai.json, yalnız sunucu okuyabilir) ve yalnız yukarıdaki servise gönderilir.',
    aiBase: 'Adres (Base URL)', aiBaseHelp: 'Yalnız “Diğer” için: OpenAI uyumlu bir API adresi, ör. yerel model için http://127.0.0.1:11434/v1',
    aiNotes: 'Modele ek talimat (isteğe bağlı)', aiNotesHelp: 'ör. “1960’lardan Türkçe defterler; eski yazımı koru.”',
    aiSave: 'Kaydet', aiTest: 'Kaydet ve anahtarı dene', aiRemoveKey: 'Anahtarı sil',
    aiTestOk: n => `Anahtar çalışıyor: ${n} model var.`, aiTestFail: m => `Deneme başarısız: ${m}`,
    aiNoKey: 'Henüz API anahtarı yok. Önce YZ ayarlarından ekleyin.', aiUsing: (p, m) => `Servis: <b>${p}</b> · model: <b>${m}</b>`,
    aiNoModel: 'Önce YZ ayarlarından bir model seçin.', aiDeclined: 'model bu sayfayı okumayı reddetti', aiEmpty: 'boş cevap',
    trIntro: 'Fotoğrafı olan sayfalar, cilt cilt. Yazısı olan sayfa yalnız “Yeniden dök” ile değişir; eski metin geçmişte kalır.',
    trAll: n => `Yazısı olmayan ${n} sayfayı dök`, trAllConfirm: n => `${n} fotoğraf YZ servisine gönderilsin mi? Her biri sizin hesabınızdan ücretlenir.`,
    trOne: 'Yazıya dök', trAgain: 'Yeniden dök', trAgainConfirm: 'Bu sayfanın metni yeni bir YZ okumasıyla değiştirilsin mi? Eski metin geçmişte kalır.',
    trQueued: 'sırada', trWorking: 'okunuyor…', trDone: 'yazısı var', trNone: 'henüz yazı yok', trError: m => `hata: ${m}`,
    trNoPhotos: 'Henüz sayfa fotoğrafı yok. Telefon sayfasından uygulamayı bağlayın ya da fotoğrafları content/pages/ içine koyun.', trVolume: n => `Cilt ${n}`,
    trQueue: n => `${n} sayfa bekliyor`, trClear: 'Hataları temizle', trOpen: 'aç',
  },
};
const T = STR[LANG];

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Math.floor(Date.now() / 1000);
const atomicWrite = (f, data, opts) => { fs.writeFileSync(f + '.tmp', data, opts); fs.renameSync(f + '.tmp', f); };
const fmtTime = t => new Date(t).toLocaleString(LANG === 'tr' ? 'tr-TR' : 'en-GB', { timeZone: TZ });

function allowed() {
  const f = path.join(DATA, 'allowed.txt');
  const lines = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n') : [];
  return [...new Set([...ADMINS, ...lines.map(s => s.replace(/#.*/, '').trim().toLowerCase()).filter(s => s.includes('@'))])];
}
function writeAllowed(list) { atomicWrite(path.join(DATA, 'allowed.txt'), T.allowedHeader + '\n' + list.join('\n') + '\n'); }

// ---------- transcript ----------
// Format of content/transcript.txt (see docs/FORMAT.md):
//   "=== 12"        start of page 12 (of volume 1)
//   "=== 2/12"      page 12 of volume 2
//   "=== 12 !blurry" the photo should be retaken
//   "# Heading"     a heading; every other non-empty line is one paragraph.
// Markers inside the text: word{?} = unsure reading, [illegible] = could not be read.
const ILLEGIBLE_RE = /\[(?:illegible|okunamadı)\]/g;
const BLURRY_RE = /!(?:blurry|bulanik)\b/;
const pageParts = no => {
  const m = /^(?:(\d+)\/)?(?:[A-Za-z]+\.)?(\d+)$/.exec(String(no).trim());
  return m ? { vol: Number(m[1] || 1), n: Number(m[2]) } : { vol: 1, n: 0 };
};
const pageLabel = no => String(no).replace(/^[A-Za-z]+\./, '');
const pageImage = no => { const { vol, n } = pageParts(no); return vol === 1 ? `pages/p${n}.jpg` : `pages/v${vol}/p${n}.jpg`; };
const pageSort = (a, b) => { const x = pageParts(a.no), y = pageParts(b.no); return x.vol - y.vol || x.n - y.n; };

function parseTranscript(txt) {
  const pages = [];
  for (const block of txt.split(/^=== /m).slice(1)) {
    const lines = block.split('\n');
    const head = lines[0];
    pages.push({
      no: head.replace(BLURRY_RE, '').trim(),
      blurry: BLURRY_RE.test(head),
      p: lines.slice(1).map(s => s.trim()).filter(Boolean).map(s => s.startsWith('# ') ? { h: 1, m: s.slice(2) } : { m: s }),
    });
  }
  return pages;
}
const TEXT = path.join(DATA, 'text.json');
const SEED = path.join(CONTENT, 'transcript.txt');
let lastSeed = 0;
function readText() {
  if (!fs.existsSync(TEXT)) {
    const first = fs.existsSync(SEED) ? parseTranscript(fs.readFileSync(SEED, 'utf8')).sort(pageSort) : [];
    writeText(first);
    return first;
  }
  const d = JSON.parse(fs.readFileSync(TEXT, 'utf8'));
  // New pages added to transcript.txt are merged in; existing pages (and their corrections) are never touched.
  if (fs.existsSync(SEED)) {
    const st = fs.statSync(SEED).mtimeMs;
    if (st !== lastSeed) {
      lastSeed = st;
      const have = new Set(d.map(s => s.no));
      const added = parseTranscript(fs.readFileSync(SEED, 'utf8')).filter(s => !have.has(s.no));
      if (added.length) { d.push(...added); d.sort(pageSort); writeText(d); }
    }
  }
  return d;
}
function writeText(d) { atomicWrite(TEXT, JSON.stringify(d, null, 1)); }
function toTxt(d) {
  return d.map(s => `=== ${s.no}${s.blurry ? ' !blurry' : ''}\n` + s.p.map(x => (x.h ? '# ' : '') + x.m).join('\n') + '\n').join('\n');
}
function markHtml(m) {
  return esc(m)
    .replace(/(\S+)\{\?\}/g, `<span class="sup" title="${esc(T.unsure)}">$1</span>`)
    .replace(ILLEGIBLE_RE, `<span class="yok">${esc(T.illegible)}</span>`);
}
const countMarks = d => {
  let a = 0, b = 0;
  for (const s of d) for (const x of s.p) { a += (x.m.match(/\{\?\}/g) || []).length; b += (x.m.match(ILLEGIBLE_RE) || []).length; }
  return [a, b];
};

// ---------- sessions ----------
function sign(v) { return crypto.createHmac('sha256', SECRET).update(v).digest('base64url'); }
function makeSession(e, name) {
  const v = Buffer.from(JSON.stringify({ e, a: name, x: now() + SESSION_SEC })).toString('base64url');
  return `${v}.${sign(v)}`;
}
function session(req) {
  if (LOCAL_DEV) return { e: ADMINS[0] || 'dev@localhost', a: 'Local dev', dev: true };
  const c = Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p.length === 2));
  const t = c[COOKIE];
  if (!t) return null;
  const [v, i] = t.split('.');
  if (!v || !i) return null;
  const expected = sign(v);
  if (expected.length !== i.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(i))) return null;
  try {
    const o = JSON.parse(Buffer.from(v, 'base64url').toString());
    if (!(o.x > now())) return null;
    if (!allowed().includes(o.e)) return null; // removed from the list = signed out at once
    return o;
  } catch { return null; }
}
const isAdmin = o => o && (o.dev || ADMINS.includes(o.e));

// ---------- phone (capture app) ----------
// An admin creates a code valid for 15 minutes; the app uses it once and receives a long-lived token.
// Only the token's sha256 is stored (data/devices.json).
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
function devices() { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'devices.json'), 'utf8')); } catch { return {}; } }
function writeDevices(d) { atomicWrite(path.join(DATA, 'devices.json'), JSON.stringify(d, null, 1), { mode: 0o600 }); }
function device(req) {
  const m = /^Bearer ([A-Za-z0-9_-]{30,})$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const d = devices(), k = hash(m[1]);
  return d[k] ? { k, ...d[k] } : null;
}
let pairing = null; // { code, x, e }
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(e) {
  const code = [...crypto.randomBytes(8)].map(x => CODE_CHARS[x % CODE_CHARS.length]).join('');
  pairing = { code, x: Date.now() + 15 * 60_000, e };
  return code;
}
// Each volume (notebook, book, box of letters…) numbers its pages from 1. Photos of volume N go to PHOTOS/volN.
const VOLUME_F = path.join(DATA, 'volume');
function activeVolume() {
  try { const n = parseInt(fs.readFileSync(VOLUME_F, 'utf8'), 10); return n >= 1 && n <= 999 ? n : 1; } catch { return 1; }
}
function photoDir(n = activeVolume()) {
  const k = path.join(PHOTOS, `vol${n}`);
  fs.mkdirSync(k, { recursive: true });
  return k;
}
const photoList = n => fs.readdirSync(photoDir(n)).filter(f => /^P\d{4}_.*\.jpg$/.test(f)).sort();
function photoStatus() {
  const volume = activeVolume();
  const l = photoList(volume);
  const pages = new Set(l.map(f => Number(f.slice(1, 5))));
  return { volume, count: l.length, pages: pages.size, last: pages.size ? Math.max(...pages) : 0 };
}
// Newest phone photo of a page, or null. Used when content/pages/ has no photo for that page.
function latestPhoto(vol, n) {
  let l;
  try { l = fs.readdirSync(path.join(PHOTOS, `vol${vol}`)); } catch { return null; }
  const pre = `P${String(n).padStart(4, '0')}_`;
  const f = l.filter(x => x.startsWith(pre) && x.endsWith('.jpg')).sort().pop();
  return f ? path.join(PHOTOS, `vol${vol}`, f) : null;
}
function pagePhoto(vol, n) {
  const f = path.join(CONTENT, vol === 1 ? `pages/p${n}.jpg` : `pages/v${vol}/p${n}.jpg`);
  return fs.existsSync(f) ? f : latestPhoto(vol, n);
}

// ---------- AI transcription (bring your own key) ----------
// The site owner picks a service and enters their own API key on the "AI settings" page. Nothing is
// sent until an admin presses a Transcribe button; pages are read one at a time. Keys are kept in
// data/ai.json (mode 0600), shown masked, and sent only to the chosen service.
const AI_PROVIDERS = {
  anthropic: { name: 'Anthropic (Claude)', base: env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com', model: 'claude-opus-5-5' },
  openai: { name: 'OpenAI', base: env.OPENAI_BASE_URL || 'https://api.openai.com/v1', model: '' },
  gemini: { name: 'Google Gemini', base: env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-flash-latest' },
  openrouter: { name: 'OpenRouter', base: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1', model: '' },
  custom: { name: LANG === 'tr' ? 'Diğer (OpenAI uyumlu)' : 'Other (OpenAI-compatible)', base: '', model: '' },
};
const AI_F = path.join(DATA, 'ai.json');
function aiStore() {
  try { const s = JSON.parse(fs.readFileSync(AI_F, 'utf8')); s.p ||= {}; return s; } catch { return { p: {} }; }
}
const writeAiStore = s => atomicWrite(AI_F, JSON.stringify(s, null, 1), { mode: 0o600 });
function aiConf() {
  const s = aiStore();
  const provider = AI_PROVIDERS[s.provider] ? s.provider : AI_PROVIDERS[env.AI_PROVIDER] ? env.AI_PROVIDER : 'anthropic';
  const P = AI_PROVIDERS[provider], o = s.p[provider] || {};
  const envKey = env.AI_API_KEY && (!env.AI_PROVIDER || env.AI_PROVIDER === provider) ? env.AI_API_KEY : '';
  return {
    provider, name: P.name, key: envKey || o.key || '', keyFromEnv: !!envKey,
    model: o.model || (env.AI_PROVIDER === provider && env.AI_MODEL) || P.model,
    base: String(provider === 'custom' ? (o.base || env.AI_BASE_URL || '') : P.base).replace(/\/+$/, ''),
    notes: s.notes || '',
  };
}
const maskKey = k => (k ? '••••' + k.slice(-4) : '');

function aiPrompt(c) {
  return `You are transcribing one photographed page (handwritten or printed) for PageScribe.
Write exactly what is on the page, in its original language and spelling. Do not translate, correct, summarize or add anything.
Output plain text only:
- one line per paragraph (join the lines of a paragraph; do not keep the line breaks of the page)
- a heading or title on its own line, starting with "# "
- a word you are not sure about: put {?} right after it, e.g. word{?}
- a word or passage you cannot read: [${T.illegibleMarker}]
- if the photo is too blurry to read reliably, make the first line exactly !blurry and transcribe what you can
- if the page is empty, output nothing
No commentary, no notes, no code fences.` + (c.notes ? `\n\nNotes from the project owner:\n${c.notes}` : '');
}
// Model output -> page in the transcript format (same rules as transcript.txt).
function aiToPage(txt) {
  let lines = String(txt || '').replace(/^```[a-z]*$/gim, '').split('\n').map(s => s.trim()).filter(Boolean);
  let blurry = false;
  if (lines[0] && BLURRY_RE.test(lines[0]) && lines[0].length < 12) { blurry = true; lines = lines.slice(1); }
  return { blurry, p: lines.map(s => { const h = /^#+\s+/.exec(s); return h ? { h: 1, m: s.slice(h[0].length) } : { m: s }; }) };
}
async function aiFetch(url, opts, ms = 300_000) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
  const txt = await r.text();
  let j = null;
  try { j = JSON.parse(txt); } catch {}
  if (!r.ok) {
    const e = j?.error, msg = typeof e === 'string' ? e : e?.message || j?.message || txt;
    throw new Error(`HTTP ${r.status}: ${String(msg).replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  if (!j) throw new Error(T.aiEmpty);
  return j;
}
// Claude models that accept server-side refusal fallbacks (another model retries a declined page).
const CLAUDE_FALLBACK = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
async function aiRead(c, jpeg) {
  const b64 = jpeg.toString('base64'), prompt = aiPrompt(c);
  if (c.provider === 'anthropic') {
    const headers = { 'x-api-key': c.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
    const body = {
      model: c.model, max_tokens: 16000,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
        { type: 'text', text: prompt },
      ] }],
    };
    if (CLAUDE_FALLBACK.has(c.model)) { headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; body.fallbacks = 'default'; }
    const j = await aiFetch(`${c.base}/v1/messages`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (j.stop_reason === 'refusal') throw new Error(T.aiDeclined);
    return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
  }
  if (c.provider === 'gemini') {
    const j = await aiFetch(`${c.base}/models/${encodeURIComponent(c.model)}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': c.key, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data: b64 } }, { text: prompt }] }] }),
    });
    const cand = j.candidates?.[0];
    if (!cand) throw new Error(j.promptFeedback?.blockReason ? `${T.aiDeclined} (${j.promptFeedback.blockReason})` : T.aiEmpty);
    return (cand.content?.parts || []).filter(x => typeof x.text === 'string' && !x.thought).map(x => x.text).join('');
  }
  // OpenAI, OpenRouter and any OpenAI-compatible API (chat completions with an image part)
  const j = await aiFetch(`${c.base}/chat/completions`, {
    method: 'POST', headers: { authorization: `Bearer ${c.key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: c.model, messages: [{ role: 'user', content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
    ] }] }),
  });
  const m = j.choices?.[0]?.message;
  if (m?.refusal) throw new Error(`${T.aiDeclined}: ${String(m.refusal).slice(0, 200)}`);
  return typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map(x => x.text || '').join('') : '';
}
// "Save and test": list the models the key can use (also proves the key works).
async function aiModels(c) {
  if (c.provider === 'anthropic') {
    const j = await aiFetch(`${c.base}/v1/models?limit=1000`, { headers: { 'x-api-key': c.key, 'anthropic-version': '2023-06-01' } }, 30_000);
    return (j.data || []).map(m => m.id);
  }
  if (c.provider === 'gemini') {
    const j = await aiFetch(`${c.base}/models?pageSize=1000`, { headers: { 'x-goog-api-key': c.key } }, 30_000);
    return (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  }
  const j = await aiFetch(`${c.base}/models`, { headers: { authorization: `Bearer ${c.key}` } }, 30_000);
  return (j.data || []).map(m => m.id);
}

// Pages that can be transcribed: every page with a photo, in content/pages/ or from the phone.
function photoPages() {
  const m = new Map(), add = (vol, n) => m.set(`${vol}/${n}`, { vol, n });
  for (const s of readText()) { const { vol, n } = pageParts(s.no); if (n) add(vol, n); }
  let vols = [];
  try { vols = fs.readdirSync(PHOTOS).map(x => /^vol(\d+)$/.exec(x)).filter(Boolean).map(x => Number(x[1])); } catch {}
  for (const vol of vols) for (const f of fs.readdirSync(path.join(PHOTOS, `vol${vol}`))) if (/^P\d{4}_.*\.jpg$/.test(f)) add(vol, Number(f.slice(1, 5)));
  return [...m.values()].filter(x => pagePhoto(x.vol, x.n)).sort((a, b) => a.vol - b.vol || a.n - b.n);
}
const pageNo = (vol, n) => (vol === 1 ? String(n) : `${vol}/${n}`);
const findPage = (d, vol, n) => d.findIndex(s => { const q = pageParts(s.no); return q.vol === vol && q.n === n; });

// One page at a time, in memory. State per page: queued / working / error (done pages drop out).
const aiState = new Map();
const aiQueue = [];
let aiBusy = false;
function aiEnqueue(items, e) {
  for (const it of items) {
    const k = `${it.vol}/${it.n}`, st = aiState.get(k);
    if (st && st.s !== 'error') continue;
    aiState.set(k, { s: 'queued' });
    aiQueue.push({ ...it, e });
  }
  aiWork();
}
async function aiWork() {
  if (aiBusy) return;
  aiBusy = true;
  try {
    while (aiQueue.length) {
      const it = aiQueue.shift(), k = `${it.vol}/${it.n}`;
      aiState.set(k, { s: 'working' });
      try {
        const c = aiConf();
        if (!c.key) throw new Error(T.aiNoKey);
        if (!c.model || (c.provider === 'custom' && !c.base)) throw new Error(T.aiNoModel);
        const f = pagePhoto(it.vol, it.n);
        if (!f) throw new Error(T.notFound);
        if (!it.again) { // never pay for a page that already has text
          const d = readText(), i = findPage(d, it.vol, it.n);
          if (i >= 0 && d[i].p.length) { aiState.delete(k); continue; }
        }
        const pg = aiToPage(await aiRead(c, fs.readFileSync(f)));
        aiSavePage(it, pg, `${c.provider}/${c.model}`);
        aiState.delete(k);
      } catch (err) {
        aiState.set(k, { s: 'error', m: String(err?.message || err).slice(0, 300) });
      }
    }
  } finally { aiBusy = false; }
}
// Writes the AI reading into data/text.json. A page with text is replaced only on "again";
// every write is logged in history.jsonl with the old text, like a correction.
function aiSavePage(it, pg, by) {
  const d = readText(), i = findPage(d, it.vol, it.n);
  const s = i >= 0 ? d[i] : null;
  if (s && s.p.length && !it.again) return false;
  const old = s ? s.p.map(x => (x.h ? '# ' : '') + x.m).join('\n') : undefined;
  if (s) { s.p = pg.p; s.blurry = pg.blurry; } else { d.push({ no: pageNo(it.vol, it.n), blurry: pg.blurry, p: pg.p }); d.sort(pageSort); }
  writeText(d);
  fs.appendFileSync(path.join(DATA, 'history.jsonl'), JSON.stringify({
    t: new Date().toISOString(), e: it.e, page: s ? s.no : pageNo(it.vol, it.n), ai: by,
    old: old || undefined, new: pg.p.map(x => (x.h ? '# ' : '') + x.m).join('\n'),
  }) + '\n');
  return true;
}

// ---------- Google sign-in ----------
let gKeys = { m: new Map(), until: 0 };
async function googleKey(kid) {
  if (gKeys.until < Date.now() || !gKeys.m.has(kid)) {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!r.ok) throw new Error('google-keys');
    const { keys } = await r.json();
    gKeys = { m: new Map(keys.map(k => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })])), until: Date.now() + 3600_000 };
  }
  return gKeys.m.get(kid);
}
async function verifyGoogle(cred) {
  const p = String(cred || '').split('.');
  if (p.length !== 3) return null;
  let h, y;
  try { h = JSON.parse(Buffer.from(p[0], 'base64url')); y = JSON.parse(Buffer.from(p[1], 'base64url')); } catch { return null; }
  if (h.alg !== 'RS256') return null;
  const k = await googleKey(h.kid);
  if (!k) return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${p[0]}.${p[1]}`), k, Buffer.from(p[2], 'base64url'));
  const t = now();
  if (!ok || !['accounts.google.com', 'https://accounts.google.com'].includes(y.iss) || y.aud !== CLIENT_ID
    || !(Number(y.exp) > t - 60) || y.email_verified !== true || typeof y.email !== 'string') return null;
  return y;
}
const attempts = new Map();
function limited(ip) {
  const s = Date.now(), l = (attempts.get(ip) || []).filter(x => s - x < 600_000);
  l.push(s); attempts.set(ip, l);
  return l.length > 20;
}

// ---------- export helpers ----------
// Page selection like "1-20" or "5,8,12-14", counted by position on the site (1-based).
function pickPages(d, spec) {
  spec = String(spec || '').replace(/\s+/g, '');
  if (!spec) return d;
  const want = new Set();
  for (const part of spec.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]), b = Number(m[2] || m[1]);
    for (let i = Math.min(a, b); i <= Math.max(a, b) && i <= d.length; i++) want.add(i);
  }
  return want.size ? d.filter((_, i) => want.has(i + 1)) : d;
}
const cleanText = m => m.replace(/(\S+)\{\?\}/g, '$1').replace(ILLEGIBLE_RE, T.illegibleShort);
function textHtml(m, keepMarks) {
  if (!keepMarks) return esc(cleanText(m));
  return esc(m).replace(/(\S+)\{\?\}/g, '<span class="sup">$1</span>').replace(ILLEGIBLE_RE, `<span class="yok">[${esc(T.illegible)}]</span>`);
}
function imageFile(no) {
  const { vol, n } = pageParts(no);
  const f = path.join(CONTENT, pageImage(no));
  return fs.existsSync(f) ? f : n ? latestPhoto(vol, n) : null;
}
const safeName = s => (String(s).normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'transcript');
const xmlEsc = s => esc(s).replace(/&#39;/g, '&apos;');

// Minimal ZIP writer (store / deflate) for EPUB.
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(entries) {
  const locals = [], centrals = []; let offset = 0;
  for (const { name, data, store } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const body = store ? raw : zlib.deflateRawSync(raw);
    const method = store ? 0 : 8, crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(0x00210000, 10); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(0x00210000, 12); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, body); centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function buildEpub(d, { keepMarks, images, pageNos }) {
  const id = 'urn:uuid:' + crypto.randomUUID();
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [], manifest = [], spine = [], toc = [], pageList = [];
  const xhtml = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xmlEsc(TEXT_LANG)}" lang="${xmlEsc(TEXT_LANG)}">
<head><meta charset="utf-8"/><title>${xmlEsc(title)}</title><link rel="stylesheet" href="style.css"/></head><body>${body}</body></html>`;
  // XHTML needs no named entities except the XML ones; esc() produces only &amp; &lt; &gt; &quot; &#39; which are valid.
  files.push({ name: 'OEBPS/title.xhtml', data: xhtml(TITLE, `<section class="title" epub:type="titlepage"><h1>${xmlEsc(TITLE)}</h1>${SUBTITLE ? `<p>${xmlEsc(SUBTITLE)}</p>` : ''}${AUTHOR ? `<p class="author">${xmlEsc(AUTHOR)}</p>` : ''}</section>`) });
  manifest.push('<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>'); spine.push('<itemref idref="title"/>');
  d.forEach((s, i) => {
    const fid = `p${String(i + 1).padStart(4, '0')}`;
    const label = pageLabel(s.no);
    let body = pageNos ? `<span epub:type="pagebreak" id="pg${fid}" role="doc-pagebreak" aria-label="${xmlEsc(label)}"></span><p class="pno">${xmlEsc(T.page)} ${xmlEsc(label)}</p>` : `<span epub:type="pagebreak" id="pg${fid}" role="doc-pagebreak" aria-label="${xmlEsc(label)}"></span>`;
    let hi = 0;
    for (const x of s.p) {
      if (x.h) { const hid = `${fid}h${hi++}`; body += `<h2 id="${hid}">${textHtml(x.m, keepMarks)}</h2>`; toc.push(`<li><a href="${fid}.xhtml#${hid}">${esc(cleanText(x.m))}</a></li>`); }
      else body += `<p>${textHtml(x.m, keepMarks)}</p>`;
    }
    const img = images && imageFile(s.no);
    if (img) {
      const iname = `img/${fid}.jpg`;
      files.push({ name: `OEBPS/${iname}`, data: fs.readFileSync(img), store: true });
      manifest.push(`<item id="i${fid}" href="${iname}" media-type="image/jpeg"/>`);
      const fig = `<figure class="photo"><img src="${iname}" alt="${xmlEsc(T.pageAlt(label))}"/></figure>`;
      const cut = body.indexOf('<h2') >= 0 || body.indexOf('<p>') >= 0 ? Math.min(...['<h2', '<p>'].map(t => body.indexOf(t)).filter(i => i >= 0)) : body.length;
      body = body.slice(0, cut) + fig + body.slice(cut); // page marker and number first, then the photo, then the text
    }
    files.push({ name: `OEBPS/${fid}.xhtml`, data: xhtml(`${T.page} ${label}`, `<section>${body}</section>`) });
    manifest.push(`<item id="${fid}" href="${fid}.xhtml" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${fid}"/>`);
    pageList.push(`<li><a href="${fid}.xhtml#pg${fid}">${xmlEsc(label)}</a></li>`);
  });
  const tocItems = toc.length ? toc.join('') : d.map((s, i) => `<li><a href="p${String(i + 1).padStart(4, '0')}.xhtml">${xmlEsc(T.page)} ${xmlEsc(pageLabel(s.no))}</a></li>`).join('');
  files.push({ name: 'OEBPS/nav.xhtml', data: xhtml(T.contents, `<nav epub:type="toc" id="toc"><h1>${xmlEsc(T.contents)}</h1><ol><li><a href="title.xhtml">${xmlEsc(TITLE)}</a></li>${tocItems}</ol></nav>
<nav epub:type="page-list" hidden="hidden"><ol>${pageList.join('')}</ol></nav>`) });
  manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  files.push({ name: 'OEBPS/style.css', data: `body{font-family:serif;line-height:1.6}p{text-indent:1.5em;margin:0 0 .6em}.pno{text-indent:0;color:#888;font-size:.8em;text-align:center;margin:1em 0}
h2{text-align:center;font-weight:normal;letter-spacing:.1em}.sup{text-decoration:underline dotted}.yok{color:#a33}.title{text-align:center;margin-top:30%}.author{font-style:italic}
figure.photo{margin:0 0 1em;text-align:center}figure.photo img{max-width:100%;max-height:95vh}` });
  manifest.push('<item id="css" href="style.css" media-type="text/css"/>');
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${xmlEsc(TEXT_LANG)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">${id}</dc:identifier><dc:title>${xmlEsc(TITLE)}</dc:title>
<dc:language>${xmlEsc(TEXT_LANG)}</dc:language>${AUTHOR ? `<dc:creator>${xmlEsc(AUTHOR)}</dc:creator>` : ''}<meta property="dcterms:modified">${modified}</meta></metadata>
<manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`;
  return zip([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
    { name: 'OEBPS/content.opf', data: opf },
    ...files,
  ]);
}

// Reads width, height and colour components from a JPEG's SOF marker.
function jpegInfo(b) {
  if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7) || m === 0xFF) { i += m === 0xFF ? 1 : 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), c: b[i + 9] };
    i += 2 + len;
  }
  return null;
}
// Streams a PDF with one JPEG per page (no re-encoding). A4 width, height follows the photo.
function sendPhotoPdf(res, d, filename) {
  const pages = d.map(s => imageFile(s.no)).filter(Boolean);
  if (!pages.length) return send(res, 404, shell(T.exportTitle, `<div class="list"><p>${esc(T.noPhotos)}</p></div>`));
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}.pdf"`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  let pos = 0; const offsets = [];
  const out = s => { const b = Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1'); pos += b.length; res.write(b); };
  const obj = (n, body) => { offsets[n] = pos; out(`${n} 0 obj\n`); for (const part of [].concat(body)) out(part); out('\nendobj\n'); };
  // 1 = catalog, 2 = pages, 3 = info; page k uses objects 4+3k (page), 5+3k (image), 6+3k (content)
  const pdfStr = s => '<FEFF' + Buffer.from(String(s), 'utf16le').swap16().toString('hex').toUpperCase() + '>'; // UTF-16BE text string
  out('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, k) => `${4 + 3 * k} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${pdfStr(TITLE)}${AUTHOR ? ` /Author ${pdfStr(AUTHOR)}` : ''} /Producer (PageScribe) >>`);
  pages.forEach((f, k) => {
    const img = fs.readFileSync(f);
    const info = jpegInfo(img) || { w: 1000, h: 1414, c: 3 };
    const W = 595.28, H = Math.round(W * info.h / info.w * 100) / 100;
    const cs = info.c === 1 ? '/DeviceGray' : info.c === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(4 + 3 * k, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${5 + 3 * k} 0 R >> >> /Contents ${6 + 3 * k} 0 R >>`);
    obj(5 + 3 * k, [`<< /Type /XObject /Subtype /Image /Width ${info.w} /Height ${info.h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${info.c === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : ''} /Length ${img.length} >>\nstream\n`, img, '\nendstream']);
    obj(6 + 3 * k, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const n = 4 + 3 * pages.length, xref = pos;
  out(`xref\n0 ${n}\n0000000000 65535 f \n` + offsets.slice(1, n).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join(''));
  out(`trailer\n<< /Size ${n} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  res.end();
}

// ---------- pages ----------
const CSS = `
body{margin:0;background:#f4efe6;color:#2b2520;font-family:Georgia,"Times New Roman",serif}
header{max-width:1100px;margin:0 auto;padding:34px 20px 10px}
h1{font-size:40px;margin:0;font-weight:normal;letter-spacing:.5px}
.sub{color:#7a6a58;margin-top:6px;font-size:17px}
.note{background:#fffaf0;border:1px solid #e2d6c2;border-radius:10px;padding:14px 18px;margin:20px 0;font-family:system-ui,sans-serif;font-size:15px;line-height:1.6}
.cover{float:right;width:110px;margin:0 0 10px 18px;border-radius:8px;box-shadow:0 2px 8px #0002;clear:right}
.who{font-family:system-ui,sans-serif;font-size:14px;color:#7a6a58;float:right}.who a{color:#7a6a58}
:root{--bar:96px}
html.read{scroll-snap-type:y mandatory;scroll-padding-top:var(--bar)}
html.read header{scroll-snap-align:start}
header{overflow:hidden;transition:max-height .35s ease,padding .35s ease,opacity .25s;max-height:900px}
body.closed header{max-height:0;padding-top:0;padding-bottom:0;opacity:0}
.page{box-sizing:border-box;height:calc(100vh - var(--bar));height:calc(100dvh - var(--bar));scroll-snap-align:start;scroll-snap-stop:always;padding:14px 20px;border-bottom:1px solid #e2d6c2}
.two{max-width:1500px;margin:0 auto;height:100%;display:grid;grid-template-columns:minmax(0,46%) 1fr;gap:28px}
.photo{height:100%;min-height:0;display:flex;align-items:center;justify-content:center}
.photo img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px;box-shadow:0 2px 10px #0002;display:block}
.text{overflow-y:auto;min-height:0;padding:4px 10px 30px 2px}
.text p{font-size:19px;line-height:1.75;margin:0 0 14px;text-indent:2em}
h3{text-align:center;letter-spacing:3px;font-weight:normal;font-size:17px;margin:0 0 18px}
.sup{background:#fdf0c4;border-bottom:2px dotted #c9a227;cursor:pointer}
.yok{background:#f6d6d0;color:#8a3a2e;font-family:system-ui,sans-serif;font-size:13px;padding:1px 6px;border-radius:4px;cursor:pointer}
.warn{background:#f6d6d0;color:#7a2e22;font-family:system-ui,sans-serif;font-size:14px;padding:8px 12px;border-radius:6px;margin-bottom:14px}
[contenteditable]:hover{background:#fffdf6;outline:1px dashed #d9c9ad}[contenteditable]:focus{outline:2px solid #c9a227;background:#fffdf6}
#bar{position:sticky;top:0;z-index:5;background:#2b2520;color:#f4efe6;font-family:system-ui,sans-serif;font-size:15px;padding:8px 16px 0}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
#bar button{font:inherit;border:0;cursor:pointer;background:#3d342c;color:#f4efe6;border-radius:999px;min-width:38px;height:38px;padding:0 12px;font-size:18px}
#bar button:hover{background:#574a3e}
#pno{font-size:17px;white-space:nowrap}#go{width:64px;font:inherit;font-size:17px;text-align:center;border:0;border-radius:8px;padding:5px 2px;background:#f4efe6;color:#2b2520}
#counter{flex:1;color:#cdbfa8;font-size:14px}#status{color:#c9e6b0}#status.err{color:#ffb4a6;font-weight:600}
#bar a.btn{font:inherit;border-radius:999px;padding:8px 18px;background:#c9a227;color:#2b2520;font-weight:600;text-decoration:none}
#strip{display:flex;gap:4px;overflow-x:auto;padding:8px 0 9px;scrollbar-width:thin;scrollbar-color:#6b5c4d transparent}
#strip a{flex:0 0 auto;min-width:34px;text-align:center;padding:5px 4px;border-radius:7px;color:#cdbfa8;text-decoration:none;font-size:14px;font-variant-numeric:tabular-nums}
#strip a:hover{background:#3d342c;color:#fff}#strip a.cur{background:#c9a227;color:#2b2520;font-weight:700}
#strip a.marked{box-shadow:inset 0 -3px 0 #c9a227}
@media(max-width:700px){.two{grid-template-columns:1fr;grid-template-rows:40% 1fr;gap:10px}.page{padding:8px 12px}.text p{font-size:18px}h1{font-size:32px}
 #counter{display:none}#pno .word{display:none}#bar a.btn{padding:7px 12px;font-size:14px;margin-left:auto}#bar{padding:6px 10px 0}.row{gap:7px;flex-wrap:nowrap}#bar button{min-width:36px;height:36px;padding:0 8px}#go{width:56px}}
.signin{max-width:440px;margin:12vh auto;background:#fff;border:1px solid #e2d6c2;border-radius:16px;padding:30px;text-align:center;font-family:system-ui,sans-serif}
.signin h1{font-family:Georgia,serif}.red{color:#8a3a2e}
.list{max-width:700px;margin:0 auto;padding:20px;font-family:system-ui,sans-serif}
.list form.line{display:flex;gap:10px;align-items:center;border-top:1px solid #e2d6c2;padding:10px 0}
.list button{font:inherit;border:0;border-radius:99px;padding:6px 16px;cursor:pointer;background:#2b2520;color:#fff}
.list h2{font-family:Georgia,serif;font-weight:normal;margin:26px 0 8px}.list input{font:inherit;padding:8px;border:1px solid #e2d6c2;border-radius:10px}
.list form.line input[type=email]{flex:1}
.card{background:#fff;border:1px solid #e2d6c2;border-radius:14px;padding:16px 18px;margin:14px 0}.card h2{margin-top:0}.card p{margin:6px 0 10px;color:#5a4e42}
.card label{display:block;margin:6px 0}.muted{color:#7a6a58;font-size:14px}
.list select,.list textarea{font:inherit;padding:8px;border:1px solid #e2d6c2;border-radius:10px;background:#fff}
.wide{display:block;box-sizing:border-box;width:100%;max-width:560px;margin-top:4px}
.trow{display:flex;gap:12px;align-items:center;border-top:1px solid #e2d6c2;padding:8px 0}.trow img{width:48px;height:64px;object-fit:cover;border-radius:4px;background:#eee}
.trow .st{flex:1}.trow .st.err{color:#8a3a2e}.trow .st.run{color:#7a5a00;font-weight:600}.trow form{margin:0}
.ok{background:#e6f2dc;border:1px solid #b9d7a3;border-radius:10px;padding:10px 14px}.bad{background:#f6d6d0;border:1px solid #e3b0a6;border-radius:10px;padding:10px 14px}
[hidden]{display:none!important}.list button:disabled{opacity:.45;cursor:not-allowed}.list .light{background:#e2d6c2;color:#2b2520}
`;
function shell(title, body) {
  return `<!doctype html><html lang="${LANG}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;
}
const CLIENT_T = JSON.stringify({ saving: T.saving, saved: T.saved, illegible: T.illegible, marker: T.illegibleMarker, notSaved: T.notSaved('§'), rem: T.remainingLong('§1', '§2') });
const EDITOR_JS = `
const BASE=${JSON.stringify(BASE)},T=${CLIENT_T};
const statusEl=document.getElementById('status');
function count(){const a=document.querySelectorAll('.text .sup').length,b=document.querySelectorAll('.text .yok').length;
 document.getElementById('counter').textContent=T.rem.replace('§1',a).replace('§2',b);}
function toSource(e){let out='';e.childNodes.forEach(n=>{if(n.nodeType===3)out+=n.textContent;
 else if(n.classList&&n.classList.contains('sup'))out+=n.textContent+'{?}';
 else if(n.classList&&n.classList.contains('yok'))out+='['+T.marker+']';else out+=n.textContent;});return out.replace(/\\s+/g,' ').trim();}
function tidy(e){e.querySelectorAll('.sup,.yok').forEach(s=>{if(!s.textContent.trim())s.remove();
 else if(s.classList.contains('yok')&&s.textContent.trim()!==T.illegible)s.replaceWith(document.createTextNode(s.textContent));});}
const pending=new Map();let failed=false;
async function save(e){const v={s:+e.dataset.s,no:e.dataset.no,i:+e.dataset.i,m:toSource(e),old:e.dataset.m};
 if(v.m===v.old)return;
 statusEl.className='';statusEl.textContent=T.saving;
 try{const r=await fetch(BASE+'/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(v)});
  const j=await r.json().catch(()=>({}));
  if(!r.ok||!j.ok)throw new Error(j.error||('HTTP '+r.status));
  e.dataset.m=v.m;failed=false;statusEl.textContent=T.saved;setTimeout(()=>{if(!failed&&statusEl.textContent===T.saved)statusEl.textContent='';},1800);
 }catch(err){failed=true;statusEl.className='err';statusEl.textContent=T.notSaved.replace('§',err.message);}}
function schedule(e){clearTimeout(pending.get(e));pending.set(e,setTimeout(()=>save(e),700));}
document.querySelectorAll('[contenteditable]').forEach(e=>{
 e.addEventListener('input',()=>{tidy(e);count();schedule(e);});
 e.addEventListener('blur',()=>{clearTimeout(pending.get(e));save(e);});
 e.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();e.blur();}});
 e.addEventListener('paste',ev=>{ev.preventDefault();document.execCommand('insertText',false,(ev.clipboardData||window.clipboardData).getData('text/plain').replace(/\\s+/g,' '));});
});
document.addEventListener('dblclick',ev=>{const s=ev.target.closest('.text .sup');if(!s)return;const e=s.closest('[contenteditable]');
 s.replaceWith(document.createTextNode(s.textContent));getSelection().removeAllRanges();count();save(e);});
document.addEventListener('click',ev=>{const s=ev.target.closest('.text .yok');if(!s)return;const r=document.createRange();r.selectNodeContents(s);
 const sel=getSelection();sel.removeAllRanges();sel.addRange(r);});
window.addEventListener('beforeunload',ev=>{if(failed){ev.preventDefault();ev.returnValue='';}});
count();`;
// Page-by-page reading: one page per screen, page strip in the bar, collapsible header (remembered).
const NAV_JS = `
(function(){
const root=document.documentElement,bar=document.getElementById('bar'),strip=document.getElementById('strip'),go=document.getElementById('go');
const secs=[...document.querySelectorAll('section.page')],links=[...strip.querySelectorAll('a')];
if(!secs.length)return;
root.classList.add('read');
function measure(){root.style.setProperty('--bar',bar.offsetHeight+'px');}
measure();addEventListener('resize',measure);
if(localStorage.getItem('scribe_top')==='closed')document.body.classList.add('closed');
document.getElementById('toggle').onclick=function(){document.body.classList.toggle('closed');
 localStorage.setItem('scribe_top',document.body.classList.contains('closed')?'closed':'open');
 if(!document.body.classList.contains('closed'))scrollTo({top:0,behavior:'smooth'});};
let cur=1;
function mark(i){if(i===cur&&links[i-1].classList.contains('cur'))return;
 links.forEach(function(a){a.classList.remove('cur');});const a=links[i-1];a.classList.add('cur');cur=i;
 if(document.activeElement!==go)go.value=secs[i-1].dataset.n;
 const sx=a.offsetLeft-strip.offsetLeft-strip.clientWidth/2+a.offsetWidth/2;strip.scrollTo({left:sx,behavior:Math.abs(sx-strip.scrollLeft)>strip.clientWidth?'auto':'smooth'});
 history.replaceState(null,'',i>1?'#s'+i:location.pathname);localStorage.setItem('scribe_last',i);}
function goTo(i){i=Math.max(1,Math.min(secs.length,i));
 secs[i-1].scrollIntoView({behavior:Math.abs(i-cur)>2?'auto':'smooth',block:'start'});mark(i);}
const io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)mark(secs.indexOf(e.target)+1);});},{threshold:0.55});
secs.forEach(function(b){io.observe(b);});
strip.addEventListener('click',function(ev){const a=ev.target.closest('a');if(!a)return;ev.preventDefault();goTo(+a.dataset.i);});
document.getElementById('prev').onclick=function(){goTo(cur-1);};
document.getElementById('next').onclick=function(){goTo(cur+1);};
function goNo(){const n=go.value.trim();const i=secs.findIndex(function(b){return b.dataset.n===n;});if(i>=0)goTo(i+1);else go.value=secs[cur-1].dataset.n;}
go.addEventListener('change',goNo);go.addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();goNo();go.blur();}});
addEventListener('keydown',function(ev){const t=ev.target;if(t.isContentEditable||t.tagName==='INPUT')return;
 if(ev.key==='ArrowRight'||ev.key==='PageDown'){ev.preventDefault();goTo(cur+1);}
 else if(ev.key==='ArrowLeft'||ev.key==='PageUp'){ev.preventDefault();goTo(cur-1);}});
const h=/^#s(\\d+)$/.exec(location.hash),last=+localStorage.getItem('scribe_last')||0,first=h?+h[1]:last;
if(first>1&&first<=secs.length){document.body.classList.add('closed');requestAnimationFrame(function(){measure();secs[first-1].scrollIntoView({block:'start'});mark(first);});}
else{mark(1);history.replaceState(null,'',location.pathname);requestAnimationFrame(function(){scrollTo(0,0);});}
})();`;
function mainPage(o) {
  const d = readText();
  const [a, b] = countMarks(d);
  const body = d.map((s, si) => {
    const n = pageLabel(s.no);
    const img = `${BASE}/file/${pageImage(s.no)}`;
    const paras = s.p.map((x, i) => {
      const attrs = `contenteditable="true" spellcheck="false" data-s="${si}" data-no="${esc(s.no)}" data-i="${i}" data-m="${esc(x.m)}"`;
      return x.h ? `<h3 ${attrs}>${markHtml(x.m)}</h3>` : `<p ${attrs}>${markHtml(x.m)}</p>`;
    }).join('');
    return `<section class="page" id="s${si + 1}" data-n="${esc(n)}"><div class="two">
<a class="photo" href="${img}" target="_blank" title="${esc(T.openPhoto)}"><img loading="lazy" src="${img}" alt="${esc(T.pageAlt(n))}"></a>
<div class="text">${s.blurry ? `<div class="warn">${esc(T.blurry)}</div>` : ''}${paras}</div></div></section>`;
  }).join('');
  const cover = fs.existsSync(path.join(CONTENT, 'pages', 'cover.jpg')) ? `<img class="cover" src="${BASE}/file/pages/cover.jpg" alt="${esc(T.cover)}">` : '';
  const admin = isAdmin(o) ? ` · <a href="${BASE}/people">${T.people}</a> · <a href="${BASE}/phone">${T.phone}</a> · <a href="${BASE}/transcribe">${T.transcribe}</a>` : '';
  return shell(TITLE, `<header><span class="who">${esc(o.a || o.e)}${admin} · <a href="${BASE}/export">${T.export}</a>${LOCAL_DEV ? '' : ` · <a href="${BASE}/signout">${T.signOut}</a>`}</span>
${cover}<h1>${esc(TITLE)}</h1><div class="sub">${SUBTITLE ? esc(SUBTITLE) + ' — ' : ''}${T.pages(d.length)}</div>
<div class="note">${T.howTo}</div></header>
<div id="bar"><div class="row"><button id="toggle" title="${esc(T.toggleTop)}">☰</button>
<button id="prev" title="${esc(T.prev)}">‹</button><span id="pno"><span class="word">${T.page} </span><input id="go" type="text" inputmode="numeric" value="1" aria-label="${esc(T.pageNo)}"> ${T.of} ${d.length}</span><button id="next" title="${esc(T.next)}">›</button>
<span id="counter">${T.remaining(a, b)}</span><span id="status"></span><a class="btn" href="${BASE}/export">${T.export}</a></div>
<nav id="strip">${d.map((s, si) => `<a href="#s${si + 1}" data-i="${si + 1}"${s.p.some(x => /\{\?\}|\[(?:illegible|okunamadı)\]/.test(x.m)) ? ` class="marked" title="${esc(T.hasMarks)}"` : ''}>${esc(pageLabel(s.no))}</a>`).join('')}</nav></div>
${body}<script>${EDITOR_JS}${NAV_JS}</script>`);
}
function signInPage() {
  return shell(TITLE, `<div class="signin"><h1>${esc(TITLE)}</h1><p>${T.privateArea}</p>
<div id="g_id_onload" data-client_id="${esc(CLIENT_ID)}" data-callback="signedIn" data-auto_prompt="false"></div>
<div class="g_id_signin" data-type="standard" data-text="signin_with" data-shape="pill" data-locale="${LANG}" style="display:inline-block"></div>
<p id="status" class="red"></p></div>
<script src="https://accounts.google.com/gsi/client" async></script>
<script>function signedIn(r){fetch(${JSON.stringify(BASE + '/signin')},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:r.credential})})
.then(x=>x.json()).then(j=>{if(j.ok)location.href=${JSON.stringify(BASE + '/')};else document.getElementById('status').textContent=j.error||${JSON.stringify(T.signInFailed)}})
.catch(()=>document.getElementById('status').textContent=${JSON.stringify(T.connError)})}</script>`);
}
function phonePage(code) {
  const d = devices(), ps = photoStatus();
  const apk = fs.existsSync(path.join(CONTENT, 'camera.apk'));
  return shell(`${T.phone} · ${TITLE}`, `<div class="list"><p><a href="${BASE}/">${T.back}</a></p><h1>${T.captureApp}</h1>
<p>${T.phoneIntro} ${esc(PHOTO_COPY_NOTE)}</p>
<h2>${T.activeVolume(ps.volume)}</h2>
<p>${T.volumeHelp}</p>
<form class="line" method="post" action="${BASE}/phone"><input type="hidden" name="op" value="volume"><input name="volume" type="number" min="1" max="999" value="${ps.volume}" style="width:90px;font-size:20px"><button>${T.changeVolume}</button></form>
<p>${T.volumeStats(ps.count, ps.pages, ps.last)}</p>
<h2>${T.step1}</h2>
${apk ? `<p><a href="${BASE}/app" style="font-size:20px">📱 ${T.downloadApk}</a></p><p class="muted">${T.unknownSources}</p>` : `<p>${T.noApk}</p>`}
<h2>${T.step2}</h2>
${code ? `<p>${T.enterCode} <b>${esc(ORIGIN + BASE)}</b></p><p style="font:600 40px ui-monospace,monospace;letter-spacing:6px;background:#fff;border:2px solid #c9a227;border-radius:12px;padding:14px;text-align:center">${esc(code.slice(0, 4))}-${esc(code.slice(4))}</p>` : ''}
<form method="post" action="${BASE}/phone"><input type="hidden" name="op" value="code"><button>${T.newCode}</button></form>
<h2>${T.paired}</h2>
${Object.entries(d).map(([k, c]) => `<form class="line" method="post" action="${BASE}/phone"><span style="flex:1">${esc(c.name)}<br><small class="muted">${T.pairedAt} ${esc(fmtTime(c.t))}${c.last ? ` · ${T.lastPhoto} ${esc(fmtTime(c.last))}` : ''}</small></span>
<input type="hidden" name="op" value="unpair"><input type="hidden" name="k" value="${esc(k)}"><button style="background:#991b1b">${T.unpair}</button></form>`).join('') || `<p>${T.noPhones}</p>`}
</div>`);
}
function peoplePage() {
  return shell(`${T.people} · ${TITLE}`, `<div class="list"><p><a href="${BASE}/">${T.back}</a></p><h1>${T.whoCanEnter}</h1>
<p>${T.peopleHelp} ${ADMINS.map(esc).join(', ') || '—'}</p>
${allowed().map(e => `<form class="line" method="post" action="${BASE}/people"><span style="flex:1">${esc(e)}</span>
${ADMINS.includes(e) ? '' : `<input type="hidden" name="remove" value="${esc(e)}"><button style="background:#991b1b">${T.remove}</button>`}</form>`).join('')}
<form class="line" method="post" action="${BASE}/people"><input name="add" type="email" placeholder="name@example.com" required><button>${T.add}</button></form></div>`);
}
const jsonScript = v => JSON.stringify(v).replace(/</g, '\\u003c');
let aiTestResult = null; // shown once on the AI settings page after "Save and test"
function aiPage() {
  const s = aiStore(), c = aiConf();
  const per = Object.fromEntries(Object.entries(AI_PROVIDERS).map(([k, P]) => {
    const o = s.p[k] || {};
    return [k, { model: o.model || P.model, mask: maskKey(o.key), models: o.models || [], base: o.base || '' }];
  }));
  const r = aiTestResult; aiTestResult = null;
  return shell(`${T.aiSettings} · ${TITLE}`, `<div class="list"><p><a href="${BASE}/transcribe">← ${T.transcribe}</a></p><h1>${T.aiTitle}</h1>
<p>${T.aiIntro}</p>
${r ? `<p class="${r.ok ? 'ok' : 'bad'}">${esc(r.m)}</p>` : ''}
<form class="card" method="post" action="${BASE}/ai" autocomplete="off">
<label>${T.aiProvider}<select class="wide" name="provider" id="prov">${Object.entries(AI_PROVIDERS).map(([k, P]) => `<option value="${k}"${k === c.provider ? ' selected' : ''}>${esc(P.name)}</option>`).join('')}</select></label>
<label>${T.aiKey}<input class="wide" type="password" name="key" id="key" autocomplete="new-password" spellcheck="false"${c.keyFromEnv ? ' disabled' : ''}></label>
<p class="muted" id="keynote">${c.keyFromEnv ? T.aiKeyEnv : c.key ? esc(T.aiKeySaved(maskKey(c.key))) : ''}</p>
<p class="muted">${T.aiKeyStored}</p>
<label>${T.aiModel}<input class="wide" name="model" id="model" list="models" spellcheck="false" value="${esc(c.model)}"></label>
<datalist id="models"></datalist><p class="muted">${T.aiModelHelp}</p>
<label id="baserow">${T.aiBase}<input class="wide" name="base" id="base" spellcheck="false" placeholder="https://…/v1" value="${esc(per.custom.base)}"></label>
<p class="muted" id="basehelp">${T.aiBaseHelp}</p>
<label>${T.aiNotes}<textarea class="wide" name="notes" rows="3">${esc(c.notes)}</textarea></label>
<p class="muted">${T.aiNotesHelp}</p>
<button name="op" value="test">${T.aiTest}</button> <button class="light" name="op" value="save">${T.aiSave}</button>
</form>
<form method="post" action="${BASE}/ai" id="rmform"${c.key && !c.keyFromEnv ? '' : ' hidden'}><input type="hidden" name="op" value="removekey"><input type="hidden" name="provider" value="${c.provider}"><button style="background:#991b1b">${T.aiRemoveKey}</button></form>
</div><script>
const PER=${jsonScript(per)},SAVED=${jsonScript(T.aiKeySaved('§'))},ENV=${jsonScript(c.keyFromEnv)},CUR=${jsonScript(c.provider)};
const prov=document.getElementById('prov'),model=document.getElementById('model'),dl=document.getElementById('models');
function show(first){const p=PER[prov.value];if(!first)model.value=p.model;
 dl.innerHTML='';p.models.forEach(function(m){const o=document.createElement('option');o.value=m;dl.appendChild(o);});
 if(!ENV)document.getElementById('keynote').textContent=p.mask?SAVED.replace('§',p.mask):'';
 document.getElementById('rmform').hidden=ENV||!p.mask||prov.value!==CUR;
 const c=prov.value==='custom';document.getElementById('baserow').hidden=!c;document.getElementById('basehelp').hidden=!c;}
prov.addEventListener('change',function(){show(false);});show(true);
</script>`);
}
function transcribePage() {
  const c = aiConf(), d = readText(), rows = photoPages();
  const ready = !!c.key && !!c.model && (c.provider !== 'custom' || !!c.base);
  const has = new Map(d.map((s, i) => { const q = pageParts(s.no); return [`${q.vol}/${q.n}`, { i, text: s.p.length > 0 }]; }));
  const empty = rows.filter(x => !has.get(`${x.vol}/${x.n}`)?.text && !aiState.has(`${x.vol}/${x.n}`));
  const stText = (k, h) => {
    const st = aiState.get(k);
    if (!st) return [h?.text ? T.trDone : T.trNone, ''];
    if (st.s === 'error') return [T.trError(st.m), 'err'];
    return [st.s === 'working' ? T.trWorking : T.trQueued, 'run'];
  };
  let lastVol = 0;
  const list = rows.map(x => {
    const k = `${x.vol}/${x.n}`, h = has.get(k), [txt, cls] = stText(k, h);
    const vh = x.vol !== lastVol ? `<h2>${T.trVolume(x.vol)}</h2>` : '';
    lastVol = x.vol;
    const busy = aiState.has(k) && aiState.get(k).s !== 'error';
    const btn = h?.text
      ? `<input type="hidden" name="again" value="1"><button class="light" data-confirm="${esc(T.trAgainConfirm)}"${ready && !busy ? '' : ' disabled'}>${T.trAgain}</button>`
      : `<button${ready && !busy ? '' : ' disabled'}>${T.trOne}</button>`;
    return `${vh}<div class="trow" id="k${x.vol}-${x.n}" data-k="${k}"><a href="${BASE}/file/${pageImage(pageNo(x.vol, x.n))}" target="_blank"><img loading="lazy" src="${BASE}/file/${pageImage(pageNo(x.vol, x.n))}" alt=""></a>
<span>${T.page} ${esc(pageNo(x.vol, x.n))}${h ? ` · <a href="${BASE}/#s${h.i + 1}">${T.trOpen}</a>` : ''}</span>
<span class="st ${cls}">${esc(txt)}</span>
<form method="post" action="${BASE}/transcribe"><input type="hidden" name="op" value="one"><input type="hidden" name="vol" value="${x.vol}"><input type="hidden" name="n" value="${x.n}">${btn}</form></div>`;
  }).join('');
  const waiting = [...aiState.values()].filter(x => x.s !== 'error').length, errors = [...aiState.values()].some(x => x.s === 'error');
  return shell(`${T.transcribe} · ${TITLE}`, `<div class="list"><p><a href="${BASE}/">${T.back}</a></p><h1>${T.aiTitle}</h1>
<p>${!c.key ? `<span class="bad" style="display:block">${T.aiNoKey}</span>` : !ready ? `<span class="bad" style="display:block">${T.aiNoModel}</span>` : T.aiUsing(esc(c.name), esc(c.model))} <a href="${BASE}/ai">${T.aiSettings} →</a></p>
<p>${T.trIntro}</p>
${empty.length ? `<form method="post" action="${BASE}/transcribe"><input type="hidden" name="op" value="all"><button data-confirm="${esc(T.trAllConfirm(empty.length))}"${ready ? '' : ' disabled'}>${T.trAll(empty.length)}</button></form>` : ''}
<p id="queue" class="muted">${waiting ? T.trQueue(waiting) : ''}</p>
${errors ? `<form method="post" action="${BASE}/transcribe"><input type="hidden" name="op" value="clear"><button class="light">${T.trClear}</button></form>` : ''}
${list || `<p>${T.trNoPhotos}</p>`}
</div><script>
document.addEventListener('submit',function(ev){const b=ev.submitter||ev.target.querySelector('button');const m=b&&b.dataset.confirm;if(m&&!confirm(m))ev.preventDefault();});
let was=${waiting};
async function poll(){try{const j=await (await fetch(${jsonScript(BASE + '/transcribe/status')})).json();
 if(j.waiting<was){location.reload();return;}was=j.waiting;}catch(e){}
 if(was)setTimeout(poll,3000);}
if(was)setTimeout(poll,3000);
</script>`);
}
function exportPage() {
  const opts = (fmt, { marks = true, images = true, pageNos = true } = {}) => `
${marks ? `<label>${T.optMarks}: <select name="marks"><option value="clean">${T.optMarksClean}</option><option value="keep">${T.optMarksKeep}</option></select></label>` : ''}
${images ? `<label>${T.optImages}: <select name="images"><option value="0">${T.optImagesNone}</option><option value="1">${T.optImagesWith}</option></select></label>` : ''}
${pageNos ? `<label><input type="checkbox" name="pagenos" value="1" checked> ${T.optPageNos}</label>` : ''}
<label>${T.optRange}: <input name="pages" placeholder="${esc(T.optRangeAll)}" style="width:160px"> <span class="muted">${T.optRangeHelp}</span></label>
<input type="hidden" name="format" value="${fmt}">`;
  return shell(`${T.exportTitle} · ${TITLE}`, `<div class="list"><p><a href="${BASE}/">${T.back}</a></p><h1>${T.exportTitle}</h1><p>${T.exportIntro}</p>
<form class="card" method="get" action="${BASE}/export/file"><h2>${T.epub}</h2><p>${T.epubHelp}</p>${opts('epub')}<button>${T.download}</button></form>
<form class="card" method="get" action="${BASE}/export/print" target="_blank"><h2>${T.pdfText}</h2><p>${T.pdfTextHelp}</p>${opts('print')}<button>${T.open}</button></form>
<form class="card" method="get" action="${BASE}/export/file"><h2>${T.pdfPhotos}</h2><p>${T.pdfPhotosHelp}</p>${opts('pdf', { marks: false, images: false, pageNos: false })}<button>${T.download}</button></form>
<form class="card" method="get" action="${BASE}/export/file"><h2>${T.txt}</h2><p>${T.txtHelp}</p>${opts('txt', { marks: false, images: false, pageNos: false })}<button>${T.download}</button></form>
</div>`);
}
function printPage(d, { keepMarks, images, pageNos }) {
  const css = `body{margin:0;background:#fff;color:#111;font-family:Georgia,"Times New Roman",serif}
.bar{position:sticky;top:0;background:#2b2520;color:#fff;padding:10px 16px;font-family:system-ui,sans-serif}.bar button{font:inherit;border:0;border-radius:99px;padding:8px 18px;background:#c9a227;font-weight:600;cursor:pointer}
main{max-width:720px;margin:0 auto;padding:30px 24px}.title{text-align:center;margin:20vh 0}.title h1{font-size:36px;font-weight:normal}
section{break-before:page;page-break-before:always}section:first-of-type{break-before:auto}
p{font-size:12pt;line-height:1.6;text-indent:1.5em;margin:0 0 .5em}h2{text-align:center;font-weight:normal;letter-spacing:.1em;font-size:14pt}
.pno{text-align:center;color:#777;font-size:9pt;text-indent:0;margin:0 0 1em}.sup{text-decoration:underline dotted}.yok{color:#a33}
figure{margin:0 0 1em;text-align:center}figure img{max-width:100%;max-height:60vh}
@page{size:A4;margin:20mm}@media print{.bar{display:none}main{padding:0}}`;
  const body = d.map(s => {
    const img = images && imageFile(s.no) ? `<figure><img src="${BASE}/file/${pageImage(s.no)}" alt=""></figure>` : '';
    return `<section>${pageNos ? `<p class="pno">${esc(T.page)} ${esc(pageLabel(s.no))}</p>` : ''}${img}${s.p.map(x => x.h ? `<h2>${textHtml(x.m, keepMarks)}</h2>` : `<p>${textHtml(x.m, keepMarks)}</p>`).join('')}</section>`;
  }).join('');
  return `<!doctype html><html lang="${esc(TEXT_LANG)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(TITLE)}</title><style>${css}</style></head><body><div class="bar"><button onclick="print()">${T.printNow}</button></div>
<main><div class="title"><h1>${esc(TITLE)}</h1>${SUBTITLE ? `<p>${esc(SUBTITLE)}</p>` : ''}${AUTHOR ? `<p><i>${esc(AUTHOR)}</i></p>` : ''}</div>${body}</main></body></html>`;
}

// ---------- responses ----------
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
function sendFile(res, rel) {
  let f = path.resolve(CONTENT, rel);
  if (!f.startsWith(CONTENT + path.sep) || !TYPES[path.extname(f).toLowerCase()]) return send(res, 404, T.notFound);
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) {
    // no photo in content/pages/: show the newest phone photo of that page, if any
    const m = /^pages\/(?:v(\d+)\/)?p(\d+)\.jpg$/.exec(rel);
    f = m && latestPhoto(Number(m[1] || 1), Number(m[2]));
    if (!f) return send(res, 404, T.notFound);
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()], 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex' });
  fs.createReadStream(f).pipe(res);
}
function send(res, code, body, extra = {}) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store', ...extra });
  res.end(body);
}
const sendJson = (res, code, o, extra = {}) => send(res, code, JSON.stringify(o), { 'Content-Type': 'application/json', ...extra });
function readBody(req, limit = 64 * 1024) {
  return new Promise((ok, fail) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', d => { b += d; if (b.length > limit) { fail(new Error('too-big')); req.destroy(); } });
    req.on('end', () => ok(b)); req.on('error', fail);
  });
}
const sameOrigin = req => !req.headers.origin || req.headers.origin === ORIGIN || req.headers.origin === `http://${req.headers.host}`;

// ---------- router ----------
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    if (BASE) {
      if (p === BASE) return send(res, 301, '', { Location: `${BASE}/` });
      if (!p.startsWith(BASE + '/')) return send(res, 404, T.notFound);
      p = p.slice(BASE.length) || '/';
    }
    const ip = req.headers['x-real-ip'] || req.socket.remoteAddress;

    if (p === '/signin' && req.method === 'POST') {
      if (!sameOrigin(req)) return sendJson(res, 403, {});
      if (limited(ip)) return sendJson(res, 429, { error: T.tooMany });
      const { credential } = JSON.parse(await readBody(req) || '{}');
      const g = await verifyGoogle(credential);
      if (!g) return sendJson(res, 401, { error: T.googleFailed });
      const e = g.email.toLowerCase();
      if (!allowed().includes(e)) return sendJson(res, 403, { error: T.notInvited(e) });
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': `${COOKIE}=${makeSession(e, String(g.name || e).slice(0, 80))}; Path=${COOKIE_PATH}; Max-Age=${SESSION_SEC}; HttpOnly${SECURE}; SameSite=Lax`,
      });
    }
    if (p === '/signout') return send(res, 302, '', { Location: `${BASE}/`, 'Set-Cookie': `${COOKIE}=; Path=${COOKIE_PATH}; Max-Age=0; HttpOnly${SECURE}; SameSite=Lax` });

    // ----- capture app endpoints (device token, not a Google session) -----
    if (p === '/api/pair' && req.method === 'POST') {
      if (limited(ip)) return sendJson(res, 429, { error: T.tooMany });
      const v = JSON.parse(await readBody(req, 4096) || '{}');
      const code = String(v.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!pairing || pairing.x < Date.now() || code.length !== 8
        || !crypto.timingSafeEqual(Buffer.from(code), Buffer.from(pairing.code))) return sendJson(res, 403, { error: T.codeWrong });
      const by = pairing.e; pairing = null; // single use
      const token = crypto.randomBytes(32).toString('base64url');
      const d = devices();
      d[hash(token)] = { name: String(v.name || 'Phone').slice(0, 60), t: Date.now(), e: by };
      writeDevices(d);
      return sendJson(res, 200, { ok: true, token, title: TITLE, ...photoStatus() });
    }
    if (p === '/api/status' && req.method === 'GET') {
      if (!device(req)) return sendJson(res, 401, { error: T.phoneUnpaired });
      return sendJson(res, 200, { ok: true, title: TITLE, ...photoStatus() });
    }
    if (p === '/api/upload' && req.method === 'POST') {
      const c = device(req);
      if (!c) return sendJson(res, 401, { error: T.phoneUnpaired });
      const pageNo = Number(u.searchParams.get('page'));
      const id = String(u.searchParams.get('id') || '');
      const time = String(u.searchParams.get('time') || '');
      if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > 9999 || !/^[a-z0-9]{6,32}$/.test(id) || !/^\d{8}-\d{6}$/.test(time))
        return sendJson(res, 400, { error: T.missingInfo });
      const name = `P${String(pageNo).padStart(4, '0')}_${time}_${id}.jpg`;
      const target = path.join(photoDir(), name);
      if (fs.existsSync(target)) { for await (const _ of req); return sendJson(res, 200, { ok: true, name, already: true }); }
      const parts = []; let n = 0;
      for await (const d of req) { n += d.length; if (n > 25 * 1024 * 1024) return sendJson(res, 413, { error: T.tooBig }); parts.push(d); }
      const b = Buffer.concat(parts);
      if (b.length < 1000 || b[0] !== 0xFF || b[1] !== 0xD8) return sendJson(res, 400, { error: T.notJpeg });
      atomicWrite(target, b);
      const d = devices(); if (d[c.k]) { d[c.k].last = Date.now(); writeDevices(d); }
      return sendJson(res, 200, { ok: true, name, ...photoStatus() });
    }

    const o = session(req);
    if (!o) {
      if (p === '/') return send(res, 200, signInPage());
      if (p === '/save') return sendJson(res, 401, { error: T.sessionLost });
      return send(res, 302, '', { Location: `${BASE}/` });
    }

    if (p === '/') return send(res, 200, mainPage(o));
    if (p.startsWith('/file/')) return sendFile(res, p.slice(6));
    if (p === '/export') return send(res, 200, exportPage());
    if (p === '/export/file' || p === '/export/print') {
      const q = u.searchParams;
      const d = pickPages(readText(), q.get('pages'));
      const opt = { keepMarks: q.get('marks') === 'keep', images: q.get('images') === '1', pageNos: q.get('pagenos') === '1' };
      const name = safeName(TITLE);
      if (p === '/export/print') return send(res, 200, printPage(d, opt));
      const fmt = q.get('format');
      if (fmt === 'epub') {
        const b = buildEpub(d, opt);
        res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Content-Length': b.length, 'Content-Disposition': `attachment; filename="${name}.epub"`, 'Cache-Control': 'no-store' });
        return res.end(b);
      }
      if (fmt === 'pdf') return sendPhotoPdf(res, d, name);
      return send(res, 200, toTxt(d), { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.txt"` });
    }
    if (p === '/save' && req.method === 'POST') {
      if (!sameOrigin(req)) return sendJson(res, 403, { error: T.forbidden });
      const v = JSON.parse(await readBody(req) || '{}');
      const d = readText();
      if (typeof v.no === 'string') v.s = d.findIndex(s => s.no === v.no); // pages may have been added meanwhile
      const x = d[v.s]?.p?.[v.i];
      const m = String(v.m ?? '').replace(/\s+/g, ' ').trim().slice(0, 20000);
      if (!x || typeof v.m !== 'string') return sendJson(res, 400, { error: T.paraNotFound });
      if (x.m !== m) {
        const old = x.m;
        x.m = m;
        writeText(d);
        fs.appendFileSync(path.join(DATA, 'history.jsonl'), JSON.stringify({ t: new Date().toISOString(), e: o.e, page: d[v.s].no, i: v.i, old, new: m, conflict: v.old !== old || undefined }) + '\n');
      }
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/app') {
      const f = path.join(CONTENT, 'camera.apk');
      if (!fs.existsSync(f)) return send(res, 404, T.notFound);
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': fs.statSync(f).size, 'Content-Disposition': 'attachment; filename="PageScribeCamera.apk"', 'Cache-Control': 'no-store' });
      return fs.createReadStream(f).pipe(res);
    }
    if (p === '/phone' && isAdmin(o)) {
      if (req.method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, T.forbidden);
        const f = new URLSearchParams(await readBody(req));
        if (f.get('op') === 'code') return send(res, 200, phonePage(newCode(o.e)));
        if (f.get('op') === 'volume') {
          const n = parseInt(f.get('volume'), 10);
          if (n >= 1 && n <= 999) atomicWrite(VOLUME_F, String(n));
        }
        if (f.get('op') === 'unpair') { const d = devices(); delete d[f.get('k')]; writeDevices(d); }
        return send(res, 303, '', { Location: `${BASE}/phone` });
      }
      return send(res, 200, phonePage(pairing && pairing.x > Date.now() ? pairing.code : null));
    }
    if (p === '/ai' && isAdmin(o)) {
      if (req.method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, T.forbidden);
        const f = new URLSearchParams(await readBody(req));
        const s = aiStore(), prov = AI_PROVIDERS[f.get('provider')] ? f.get('provider') : 'anthropic';
        const pv = (s.p[prov] ||= {});
        if (f.get('op') === 'removekey') { delete pv.key; delete pv.models; }
        else {
          s.provider = prov;
          pv.model = String(f.get('model') || '').trim().slice(0, 200);
          const key = String(f.get('key') || '').trim();
          if (key) { pv.key = key.slice(0, 1000); delete pv.models; }
          if (prov === 'custom') { const b = String(f.get('base') || '').trim(); pv.base = /^https?:\/\/[^\s]+$/.test(b) ? b.slice(0, 300) : ''; }
          s.notes = String(f.get('notes') || '').trim().slice(0, 4000);
        }
        writeAiStore(s);
        if (f.get('op') === 'test') {
          try {
            const c = aiConf();
            if (!c.key) throw new Error(T.aiNoKey);
            const l = await aiModels(c);
            const s2 = aiStore(); (s2.p[prov] ||= {}).models = l.slice(0, 500); writeAiStore(s2);
            aiTestResult = { ok: true, m: T.aiTestOk(l.length) };
          } catch (e) { aiTestResult = { ok: false, m: T.aiTestFail(e.message) }; }
        }
        return send(res, 303, '', { Location: `${BASE}/ai` });
      }
      return send(res, 200, aiPage());
    }
    if (p === '/transcribe/status' && isAdmin(o)) {
      return sendJson(res, 200, { waiting: [...aiState.values()].filter(x => x.s !== 'error').length, state: Object.fromEntries(aiState) });
    }
    if (p === '/transcribe' && isAdmin(o)) {
      if (req.method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, T.forbidden);
        const f = new URLSearchParams(await readBody(req));
        let back = '';
        if (f.get('op') === 'one') {
          const vol = Number(f.get('vol')), n = Number(f.get('n'));
          if (Number.isInteger(vol) && Number.isInteger(n) && vol >= 1 && n >= 1 && pagePhoto(vol, n)) {
            aiEnqueue([{ vol, n, again: f.get('again') === '1' }], o.e);
            back = `#k${vol}-${n}`;
          }
        }
        if (f.get('op') === 'all') {
          const d = readText();
          aiEnqueue(photoPages().filter(x => { const i = findPage(d, x.vol, x.n); return i < 0 || !d[i].p.length; }).map(x => ({ ...x, again: false })), o.e);
        }
        if (f.get('op') === 'clear') for (const [k, v] of aiState) if (v.s === 'error') aiState.delete(k);
        return send(res, 303, '', { Location: `${BASE}/transcribe${back}` });
      }
      return send(res, 200, transcribePage());
    }
    if (p === '/people' && isAdmin(o)) {
      if (req.method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, T.forbidden);
        const f = new URLSearchParams(await readBody(req));
        let l = allowed().filter(e => !ADMINS.includes(e));
        const add = String(f.get('add') || '').trim().toLowerCase(), remove = String(f.get('remove') || '').trim().toLowerCase();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(add) && !l.includes(add)) l.push(add);
        if (remove) l = l.filter(e => e !== remove);
        writeAllowed(l);
        return send(res, 303, '', { Location: `${BASE}/people` });
      }
      return send(res, 200, peoplePage());
    }
    return send(res, 404, shell(T.notFound, `<div class="list"><h1>${T.pageNotFound}</h1></div>`));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: T.serverError });
    else res.end();
  }
}).listen(PORT, HOST, () => console.log(`PageScribe listening on http://${HOST}:${PORT}${BASE}/`));
