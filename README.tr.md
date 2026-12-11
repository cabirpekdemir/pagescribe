# PageScribe

*[English](README.md)*

**Fotoğrafı çekilmiş sayfaları; ailenin, öğrencilerin ya da gönüllülerin birlikte düzeltebileceği bir metne dönüştürür — sayfa sayfa, fotoğrafın hemen yanında.**

PageScribe ilk olarak bir ailenin el yazısı hatırat defterlerini dijitale aktarmak için yapıldı;
ama sayfası olan her şeyde işe yarar: günlükler ve defterler, eski el yazmaları, basılı tarihî
kitaplar, mektuplar, hesap defterleri, arşiv kutuları.

![Okuma görünümü](docs/screenshots/reading-view.png)

## Ne yapar?

- **Telefon çekim uygulaması (Android).** Sayfaları telefonun kendi kamerasıyla çekersiniz. Sayfa
  numarası her çekimde kendiliğinden artar; bulanık fotoğraf fark edilir ve yeniden çekmeniz
  istenir; internet yoksa fotoğraflar telefonda sırada bekler. Telefon siteye bir kerelik 8 harfli
  kodla bağlanır, telefonda şifre yoktur.
- **Sunucu.** **Hiç dış paketi olmayan** tek bir Node.js dosyası. Fotoğrafları alır, cilt cilt
  (1. defter, 2. defter…) saklar ve döküm sitesini sunar.
- **Düzeltilebilir döküm sitesi.** Google ile giriş ve davetli listesi. Her ekranda bir sayfa:
  solda fotoğraf, sağda metin. Tıklayıp yazarak düzeltilir, kendiliğinden kaydolur. Emin olunmayan
  kelimeler sarı, okunamayan yerler kırmızıdır; sayfa şeridi işin nerede kaldığını gösterir. Her
  değişiklik kaydedilir (kim, ne zaman, önce, sonra).
- **Dışa aktarma.** Düzeltilmiş metni **EPUB** (e-kitap), **sayfa fotoğraflarından PDF**,
  **metinden PDF için yazdırma görünümü** (tarayıcının "PDF olarak kaydet"i) ya da **düz metin**
  olarak indirin. Seçenekler: işaretler kalsın ya da kalksın, sayfa fotoğrafları eklensin, sayfa
  numaraları görünsün, sayfa aralığı.
- **Kendi anahtarınızla yapay zekâ dökümü (isteğe bağlı).** Bir servis seçin — Anthropic (Claude),
  OpenAI, Google Gemini, OpenRouter ya da yerel model dahil OpenAI uyumlu herhangi bir API —, kendi
  API anahtarınızı yapıştırın ve tek sayfa için ya da yazısı olmayan bütün sayfalar için
  **Yazıya dök**'e basın. Ücreti servise doğrudan siz ödersiniz; düğmeye basmadan hiçbir şey
  gönderilmez. Ayarlar sitede **Yazıya dök → YZ ayarları** sayfasındadır (yalnız yöneticiler).
  Anahtar yalnız sunucuda `data/ai.json` içinde (0600) saklanır, sayfada yalnız son dört hanesi
  görünür ve yalnız seçtiğiniz servise gönderilir. Yazısı olan sayfa yalnız **Yeniden dök** ile
  değişir, eski metin `history.jsonl`'de kalır.
- **İsteğe bağlı bulut kopyası.** Küçük bir rclone betiği gelen fotoğrafları Google Drive'a ya da
  başka bir depolamaya kopyalar.

Fotoğrafları kendiniz de (elle, OCR ile ya da başka bir araçla) basit bir metin biçiminde
dökebilirsiniz; davetliler sitede her iki durumda da düzeltir. Biçim için
[docs/FORMAT.md](docs/FORMAT.md) (İngilizce).

| Dışa aktarma | Telefon bağlama |
| --- | --- |
| ![Dışa aktarma](docs/screenshots/export.png) | ![Telefon sayfası](docs/screenshots/phone-pairing.png) |

<p align="center"><img src="docs/screenshots/phone-camera.png" width="270" alt="Android kamera uygulaması"><br><em>Çekimden hemen sonra Android kamera uygulaması: netlik puanı, önizleme, yükleme sırası.</em></p>

## Bilgisayarda deneyin (2 dakika)

Node.js 18 ya da daha yenisi gerekir.

```bash
git clone https://github.com/cabirpekdemir/pagescribe.git
cd pagescribe
LOCAL_DEV=1 UI_LANG=tr node server.mjs
```

<http://127.0.0.1:5160/scribe/> adresini açın. `LOCAL_DEV=1` girişi atlar ve sizi yönetici yapar;
sunucu bu kipte yalnız kendi bilgisayarınızda (localhost) dinlerse açılır. Üç örnek sayfa
`content/` klasöründedir; düzeltmeleriniz `data/` klasörüne yazılır.

## Sunucuya kurulum

### 1. Dosyalar ve ayarlar

```bash
sudo mkdir -p /opt/pagescribe && sudo cp -r server.mjs content scripts /opt/pagescribe/
sudo cp .env.example /etc/pagescribe.env && sudo nano /etc/pagescribe.env
```

Bütün ayarlar ortam değişkenidir; [.env.example](.env.example) her birini açıklar. Önemlileri:
`PUBLIC_ORIGIN`, `BASE_PATH`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `SITE_TITLE`, `UI_LANG`
(`en` ya da `tr`).

Kendi malzemenizi `content/` içine koyun: `transcript.txt` ve sayfa fotoğrafları `pages/p1.jpg`,
`pages/p2.jpg`… (önce örnek sayfaları silin).

### 2. Servis olarak çalıştırma

Sıkılaştırılmış systemd birimi: [deploy/pagescribe.service](deploy/pagescribe.service)

```bash
sudo useradd --system --home /opt/pagescribe --shell /usr/sbin/nologin pagescribe
sudo mkdir -p /opt/pagescribe/data && sudo chown -R pagescribe /opt/pagescribe/data /opt/pagescribe/content
sudo cp deploy/pagescribe.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now pagescribe
```

### 3. nginx (HTTPS)

[deploy/nginx.conf.example](deploy/nginx.conf.example) içindeki bloğu HTTPS sitenize ekleyin
(örneğin `certbot --nginx` sonrası). `/scribe/` adresini sunucuya yönlendirir, ziyaretçinin IP'sini
iletir (giriş denemesi sınırı için) ve sayfa fotoğrafları için 25 MB yüklemeye izin verir.

### 4. Google ile giriş

1. [Google Cloud konsolu](https://console.cloud.google.com/apis/credentials) → proje oluşturun →
   **OAuth izin ekranı**: kullanıcı türü *Harici*, uygulama adı ve e-postanız. Hassas izin
   gerekmez (yalnız temel profil ve e-posta).
2. **Kimlik bilgileri → Kimlik bilgisi oluştur → OAuth istemci kimliği → Web uygulaması.**
3. **Yetkili JavaScript kaynakları**na `PUBLIC_ORIGIN` adresinizi ekleyin, ör.
   `https://example.com` (girişi bilgisayarda denemek isterseniz `http://localhost:5160` de).
   Yönlendirme adresi gerekmez.
4. İstemci kimliğini `GOOGLE_CLIENT_ID`'ye yazın.
5. `ADMIN_EMAILS`'e kendi adresinizi yazın. Diğerlerini sitede **Kişiler** sayfasından davet edin.

Sunucu Google'ın imzalı kimlik jetonunu kendisi doğrular (imza, hedef, süre, doğrulanmış e-posta),
sonra kendi imzalı oturum çerezini kullanır. Listeden çıkarılan kişinin oturumu hemen düşer.

### 5. Yedekleme

`data/` klasörünü yedekleyin: bütün düzeltmeler (`text.json`), tam değişiklik geçmişi
(`history.jsonl`), davetli listesi ve bağlı telefonlar oradadır. Telefondan gelen fotoğraflar,
`PHOTO_DIR` vermediyseniz `data/photos/` içindedir; [scripts/drive-sync.sh](scripts/drive-sync.sh)
onları birkaç dakikada bir buluta kopyalayabilir.

## Android uygulaması

Uygulama kütüphanesiz düz Java'dır ve **Gradle olmadan**, yalnız Android komut satırı araçlarıyla
derlenir (JDK 17, `build-tools`, bir `platforms/android-NN`).

```bash
cd android
SERVER_URL=https://example.com/scribe ./build.sh
```

- `SERVER_URL` yalnız bağlama ekranında hazır yazılı gelir; uygulamada başka adres yazılabilir.
- APK `content/camera.apk` olarak çıkar; yöneticiler sitenin **Telefon** sayfasında indirme
  bağlantısını görür. Android 10 ve üstüne kurulur ("bilinmeyen kaynak" izni gerekir).
- İlk derleme bir imza anahtarı üretir: `android/signing.keystore` ve `android/signing.pass`.
  **Bunları kaybetmeyin ve asla git'e koymayın.** Android güncellemeyi yalnız aynı anahtarla
  imzalanmışsa kurar.
- Kendi derlemenizi dağıtmadan önce `com.example.pagescribe` paket adını (`AndroidManifest.xml`,
  kaynak klasörü ve `build.sh`) değiştirin.
- `JAVA_HOME`, `ANDROID_HOME` ve diğer ayarlar için `build.sh`'a bakın.

Bağlamak için: sitede **Telefon → Yeni bağlantı kodu üret**, sonra uygulamaya sunucu adresini ve
kodu yazın. Sunucuda telefonun jetonunun yalnız özeti saklanır; telefonun bağlantısı aynı sayfadan
kesilebilir. Sonraki deftere ya da kitaba geçince Telefon sayfasında **cildi** değiştirin ve
uygulamada sayfa numarasını 1 yapın.

## Gizlilik ve güvenlik

- Bütün sayfalar `noindex` gönderir; giriş yapmadan hiçbir şey görünmez. Telefon yükleme uçları
  yalnız bağlı cihazın jetonunu ve yalnız JPEG dosyasını kabul eder.
- `data/`, gerçek `content/` klasörünüz, `.env` ve Android imza anahtarı git'e girmemeli
  (`.gitignore`'a bakın). Bir çatallama yayımlarsanız, hakkınız yoksa dökmekte olduğunuz malzemeyi
  koymayın.
- Arayüz İngilizce ve Türkçedir (`UI_LANG`). Yeni dil için `server.mjs` içindeki `STR`'ye bir blok
  ve `MainActivity.java` içindeki `t()` çağrılarına karşılık eklenir.

## Lisans

[MIT](LICENSE). PageScribe'ı ticari dahil kullanabilir, değiştirebilir ve dağıtabilirsiniz; tek
şart, her kopyada telif notunun ve lisans metninin kalmasıdır — atıf şartı budur.

**Neden AGPL değil de MIT?** İkisi de açık kaynaktır. MIT kısa ve serbesttir: notu koruduğu sürece
herkes kodun üstüne bir şey kurabilir, kapalı ürünlerde bile. AGPL ise "copyleft" ekler: değiştirilmiş
bir sürümü *başkalarına web sitesi olarak* çalıştıran herkes değişikliklerini de AGPL ile yayımlamak
zorundadır. AGPL, projenin birinin elinde kapalı ücretli bir hizmete dönüşmesine karşı korur; MIT
ise en geniş kullanımı sağlar — arşivler, okullar, aileler ve küçük projeler hukuki kaygı duymadan
benimseyebilir. PageScribe geniş kitlece benimsenmesi istenen küçük, kendi sunucunuzda çalışan bir
araç olduğu için MIT daha uygundur.

## Katkı

Hata bildirimi ve katkılar memnuniyetle karşılanır. Sunucuda "dış paket yok", uygulamada "Gradle yok"
kuralını koruyun: PageScribe'ı küçük bir sunucuda ya da eski bir dizüstünde kolayca çalıştırılabilir
kılan bunlardır.
