package com.example.pagescribe;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputFilter;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;

/**
 * PageScribe Camera — photographs the pages of a notebook, manuscript or book with the phone's own
 * camera app and uploads them to a PageScribe server.
 *  - The page number goes up by one after every shot (and can be changed by hand).
 *  - Blurry photos are detected (variance of the Laplacian) and the user is asked to retake them.
 *  - Photos that could not be sent wait in a queue on the phone and go out when the internet is back.
 *  - The full-resolution original stays in the phone's gallery under "Pictures/PageScribe".
 */
public class MainActivity extends Activity {
    static final int SHOOT = 41;
    static final int LONG_EDGE = 2400;      // long edge of the uploaded photo (plenty for reading)
    static final double SHARP_MIN = 160;    // below this = "blurry" (tuned on sample pages: blurry ~90-100, sharp 240+)
    static final String GALLERY_DIR = "PageScribe";

    static final Object LOCK = new Object();
    static Thread sender;
    static volatile MainActivity active;

    final Handler main = new Handler(Looper.getMainLooper());
    SharedPreferences prefs;
    File queue;
    LinearLayout root;
    TextView pageText, info, status;
    Button shootButton;
    ImageView preview;
    Uri pendingUri;

    // ------------------------------------------------------------ interface text (English / Turkish)
    static final boolean TR = "tr".equals(Locale.getDefault().getLanguage());
    static String t(String en, String tr) { return TR ? tr : en; }

    // ------------------------------------------------------------ lifecycle
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("k", MODE_PRIVATE);
        queue = new File(getFilesDir(), "queue");
        queue.mkdirs();
        String u = prefs.getString("pendingUri", null);
        if (u != null) pendingUri = Uri.parse(u);
        active = this;
        if (prefs.getString("token", null) == null) pairScreen(); else mainScreen();
        startSender();
    }
    @Override protected void onResume() { super.onResume(); active = this; wake(); refreshStatus(); serverStatus(); }
    @Override protected void onDestroy() { if (active == this) active = null; super.onDestroy(); }

    // ------------------------------------------------------------ helpers
    int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }
    TextView text(String s, float size, int color) {
        TextView t = new TextView(this); t.setText(s); t.setTextSize(size); t.setTextColor(color); t.setLineSpacing(0, 1.2f); return t;
    }
    Button button(String s, int bg, int color, float size) {
        Button d = new Button(this); d.setText(s); d.setAllCaps(false); d.setTextSize(size); d.setTextColor(color);
        GradientDrawable g = new GradientDrawable(); g.setColor(bg); g.setCornerRadius(dp(40)); d.setBackground(g);
        d.setPadding(dp(18), dp(10), dp(18), dp(10)); return d;
    }
    LinearLayout.LayoutParams lp(int w, int h, int top) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h); p.topMargin = dp(top); return p;
    }
    void layout() {
        ScrollView sv = new ScrollView(this); sv.setFitsSystemWindows(true); sv.setBackgroundColor(Color.rgb(244, 239, 230));
        root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(dp(22), dp(18), dp(22), dp(30));
        sv.addView(root); setContentView(sv);
        TextView b = text(prefs.getString("title", "PageScribe"), 28, Color.rgb(43, 37, 32)); b.setTypeface(Typeface.SERIF); root.addView(b);
    }
    String token() { return prefs.getString("token", null); }
    String server() { return prefs.getString("server", Config.SERVER_URL); }
    int page() { return prefs.getInt("page", 1); }
    void setPage(int n) { prefs.edit().putInt("page", Math.max(1, Math.min(9999, n))).apply(); showPage(); }
    void showPage() {
        if (pageText == null) return;
        pageText.setText(t("Page ", "Sayfa ") + page());
        shootButton.setText("📷   " + t("Photograph page " + page(), "Sayfa " + page() + "'i çek"));
    }
    static String normalizeServer(String s) {
        s = s.trim().replaceAll("/+$", "");
        if (!s.isEmpty() && !s.matches("(?i)^https?://.*")) s = "https://" + s;
        return s;
    }

    // ------------------------------------------------------------ pairing screen
    void pairScreen() {
        pageText = null;
        layout();
        root.addView(text(t("Let's connect this phone", "Telefonu bağlayalım"), 20, Color.rgb(43, 37, 32)), lp(-1, -2, 18));
        root.addView(text(t("On a computer, open your PageScribe site → \"Phone\" (top right) → \"Create a new pairing code\". Enter the server address and the 8-letter code shown there.",
                "Bilgisayarda PageScribe sitenizi açın → sağ üstte \"Telefon\" → \"Yeni bağlantı kodu üret\". Orada görünen sunucu adresini ve 8 harfli kodu aşağıya yazın."), 16, Color.rgb(90, 78, 66)), lp(-1, -2, 8));
        root.addView(text(t("Server address:", "Sunucu adresi:"), 14, Color.rgb(122, 106, 88)), lp(-1, -2, 14));
        final EditText url = new EditText(this); url.setText(server()); url.setHint("https://example.com/scribe"); url.setSingleLine(true);
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        root.addView(url, lp(-1, -2, 4));
        final EditText code = new EditText(this);
        code.setHint("ABCD-EFGH"); code.setTextSize(28); code.setTypeface(Typeface.MONOSPACE); code.setGravity(Gravity.CENTER);
        code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setFilters(new InputFilter[]{new InputFilter.LengthFilter(9), new InputFilter.AllCaps()});
        root.addView(code, lp(-1, -2, 18));
        root.addView(text(t("Name of this phone (shown in the list):", "Bu telefonun adı (listede görünür):"), 14, Color.rgb(122, 106, 88)), lp(-1, -2, 14));
        final EditText name = new EditText(this); name.setText(Build.MANUFACTURER + " " + Build.MODEL); name.setSingleLine(true);
        root.addView(name, lp(-1, -2, 4));
        final TextView err = text("", 15, Color.rgb(153, 27, 27));
        final Button connect = button(t("Connect", "Bağlan"), Color.rgb(201, 162, 39), Color.rgb(43, 37, 32), 20);
        root.addView(connect, lp(-1, dp(64), 20));
        root.addView(err, lp(-1, -2, 12));
        connect.setOnClickListener(v -> {
            final String k = code.getText().toString().replaceAll("[^A-Za-z0-9]", "").toUpperCase(Locale.ROOT);
            final String srv = normalizeServer(url.getText().toString());
            if (srv.isEmpty()) { err.setText(t("Enter the server address.", "Sunucu adresini yazın.")); return; }
            if (k.length() != 8) { err.setText(t("The code must be 8 letters.", "Kod 8 harf olmalı.")); return; }
            connect.setEnabled(false); err.setText(t("Connecting…", "Bağlanıyor…"));
            final String phoneName = name.getText().toString().trim();
            new Thread(() -> {
                try {
                    JSONObject g = new JSONObject(); g.put("code", k); g.put("name", phoneName);
                    JSONObject c = request(srv, "POST", "/api/pair", g.toString().getBytes("UTF-8"), "application/json", null);
                    if (c.optBoolean("ok")) {
                        prefs.edit().putString("server", srv).putString("token", c.getString("token"))
                                .putString("title", c.optString("title", "PageScribe")).putInt("page", c.optInt("last", 0) + 1).apply();
                        main.post(() -> { mainScreen(); wake(); });
                    } else main.post(() -> { err.setText(c.optString("error", t("Could not connect.", "Bağlanamadı."))); connect.setEnabled(true); });
                } catch (Exception e) {
                    main.post(() -> { err.setText(t("Could not reach the server: ", "Sunucuya ulaşılamadı: ") + e.getMessage()); connect.setEnabled(true); });
                }
            }).start();
        });
    }

    // ------------------------------------------------------------ main screen
    void mainScreen() {
        layout();
        LinearLayout row = new LinearLayout(this); row.setGravity(Gravity.CENTER_VERTICAL);
        Button minus = button("−", Color.WHITE, Color.rgb(43, 37, 32), 26);
        Button plus = button("+", Color.WHITE, Color.rgb(43, 37, 32), 26);
        pageText = text("", 34, Color.rgb(43, 37, 32)); pageText.setGravity(Gravity.CENTER); pageText.setTypeface(Typeface.SERIF, Typeface.BOLD);
        row.addView(minus, new LinearLayout.LayoutParams(dp(64), dp(64)));
        row.addView(pageText, new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(plus, new LinearLayout.LayoutParams(dp(64), dp(64)));
        root.addView(row, lp(-1, -2, 18));
        root.addView(text(t("Tap the page number to type it in.", "Sayfa numarasına dokunup elle de yazabilirsiniz."), 13, Color.rgb(122, 106, 88)), lp(-1, -2, 4));
        minus.setOnClickListener(v -> setPage(page() - 1));
        plus.setOnClickListener(v -> setPage(page() + 1));
        pageText.setOnClickListener(v -> askPage());

        shootButton = button("", Color.rgb(201, 162, 39), Color.rgb(43, 37, 32), 24);
        shootButton.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(shootButton, lp(-1, dp(150), 18));
        shootButton.setOnClickListener(v -> shoot());

        info = text("", 17, Color.rgb(43, 37, 32)); root.addView(info, lp(-1, -2, 16));
        preview = new ImageView(this); preview.setScaleType(ImageView.ScaleType.FIT_CENTER); preview.setAdjustViewBounds(true);
        root.addView(preview, lp(-1, dp(260), 8)); preview.setVisibility(View.GONE);

        status = text("", 15, Color.rgb(90, 78, 66)); root.addView(status, lp(-1, -2, 16));
        root.addView(text(t("Tip: photograph the page in good light, holding the phone steady and parallel to the paper. The whole page and its page number should be visible. Flash often gives the most even light.",
                "İpucu: sayfayı aydınlık bir yerde, telefonu sabit ve kâğıda paralel tutarak çekin. Sayfanın tamamı ve sayfa numarası görünsün. Flaş çoğu zaman en eşit ışığı verir."), 14, Color.rgb(122, 106, 88)), lp(-1, -2, 18));
        TextView cut = text(t("Disconnect this phone", "Bu telefonun bağlantısını kes"), 14, Color.rgb(153, 27, 27)); cut.setPadding(0, dp(12), 0, dp(12));
        root.addView(cut, lp(-2, -2, 18));
        cut.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage(t("Disconnect? You will need a new code to connect again. Photos waiting to be sent stay on the phone.",
                        "Bağlantı kesilsin mi? Sonra yeni kodla tekrar bağlamanız gerekir. Bekleyen fotoğraflar telefonda kalır."))
                .setPositiveButton(t("Disconnect", "Kes"), (d, w) -> { prefs.edit().remove("token").apply(); pairScreen(); })
                .setNegativeButton(t("Cancel", "Vazgeç"), null).show());
        showPage();
        refreshStatus();
    }

    void askPage() {
        final EditText e = new EditText(this); e.setInputType(InputType.TYPE_CLASS_NUMBER); e.setText(String.valueOf(page())); e.selectAll();
        new AlertDialog.Builder(this).setTitle(t("Page number", "Sayfa numarası")).setView(e)
                .setPositiveButton("OK", (d, w) -> { try { setPage(Integer.parseInt(e.getText().toString().trim())); } catch (Exception ignored) { } })
                .setNegativeButton(t("Cancel", "Vazgeç"), null).show();
    }

    // ------------------------------------------------------------ capture
    static String timestamp() { return new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new Date()); }

    void shoot() {
        String name = String.format(Locale.ROOT, "P%04d_%s.jpg", page(), timestamp());
        ContentValues cv = new ContentValues();
        cv.put(MediaStore.Images.Media.DISPLAY_NAME, name);
        cv.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + GALLERY_DIR);
        Uri u;
        try { u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv); }
        catch (Exception e) { showInfo(t("Could not make room in the gallery: ", "Galeriye yer açılamadı: ") + e.getMessage(), true); return; }
        if (u == null) { showInfo(t("Could not make room in the gallery.", "Galeriye yer açılamadı."), true); return; }
        pendingUri = u;
        prefs.edit().putString("pendingUri", u.toString()).putInt("pendingPage", page()).apply();
        Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        i.putExtra(MediaStore.EXTRA_OUTPUT, u);
        i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivityForResult(i, SHOOT); }
        catch (ActivityNotFoundException e) { deleteFromGallery(u); showInfo(t("No camera app found on this phone.", "Telefonda kamera uygulaması bulunamadı."), true); }
    }

    void deleteFromGallery(Uri u) { try { if (u != null) getContentResolver().delete(u, null, null); } catch (Exception ignored) { } }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        if (req != SHOOT) return;
        final Uri u = pendingUri;
        final int pageNo = prefs.getInt("pendingPage", page());
        pendingUri = null; prefs.edit().remove("pendingUri").apply();
        if (u == null) return;
        if (result != RESULT_OK) { deleteFromGallery(u); showInfo(t("Capture cancelled.", "Çekim iptal edildi."), false); return; }
        showInfo(t("Preparing the photo…", "Fotoğraf hazırlanıyor…"), false);
        if (shootButton != null) shootButton.setEnabled(false);
        new Thread(() -> process(u, pageNo)).start();
    }

    /** Reads the photo, rotates and shrinks it, measures sharpness, then shows it before queueing. */
    void process(Uri u, int pageNo) {
        try {
            byte[] raw;
            try (InputStream in = getContentResolver().openInputStream(u)) { raw = readAll(in); }
            if (raw.length < 1000) throw new Exception(t("the camera did not save the file", "kamera dosyayı kaydetmedi"));
            BitmapFactory.Options o = new BitmapFactory.Options(); o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
            int longest = Math.max(o.outWidth, o.outHeight), ss = 1;
            while (longest / (ss * 2) >= LONG_EDGE) ss *= 2;
            o = new BitmapFactory.Options(); o.inSampleSize = ss;
            Bitmap bm = BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
            if (bm == null) throw new Exception(t("could not open the photo", "fotoğraf açılamadı"));
            int ori = new ExifInterface(new java.io.ByteArrayInputStream(raw)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            int deg = ori == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : ori == ExifInterface.ORIENTATION_ROTATE_180 ? 180 : ori == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
            float scale = Math.min(1f, LONG_EDGE / (float) Math.max(bm.getWidth(), bm.getHeight()));
            Matrix m = new Matrix(); m.postScale(scale, scale); if (deg != 0) m.postRotate(deg);
            Bitmap out = Bitmap.createBitmap(bm, 0, 0, bm.getWidth(), bm.getHeight(), m, true);
            if (out != bm) bm.recycle();
            final double sharp = sharpness(out);
            final String name = String.format(Locale.ROOT, "P%04d_%s_%s", pageNo, timestamp(), UUID.randomUUID().toString().replace("-", "").substring(0, 12));
            final File hold = new File(queue, name + ".hold");
            try (OutputStream os = new FileOutputStream(hold)) { out.compress(Bitmap.CompressFormat.JPEG, 88, os); }
            float k = 900f / Math.max(out.getWidth(), out.getHeight());
            final Bitmap small = Bitmap.createScaledBitmap(out, Math.round(out.getWidth() * k), Math.round(out.getHeight() * k), true);
            out.recycle();
            main.post(() -> showResult(u, pageNo, hold, small, sharp));
        } catch (Throwable e) {
            deleteFromGallery(u);
            main.post(() -> { if (shootButton != null) shootButton.setEnabled(true); showInfo(t("Could not process the photo: ", "Fotoğraf işlenemedi: ") + e.getMessage() + t(". Please take it again.", ". Tekrar çekin."), true); });
        }
    }

    void showResult(Uri u, int pageNo, File hold, Bitmap small, double sharp) {
        if (shootButton != null) shootButton.setEnabled(true);
        if (preview != null) { preview.setImageBitmap(small); preview.setVisibility(View.VISIBLE); }
        if (sharp < SHARP_MIN) {
            showInfo("⚠ " + t("Page " + pageNo + " looks blurry", "Sayfa " + pageNo + " bulanık görünüyor") + " (" + t("sharpness ", "netlik ") + Math.round(sharp) + ").", true);
            new AlertDialog.Builder(this).setTitle(t("Blurry photo", "Fotoğraf bulanık"))
                    .setMessage(t("Page " + pageNo + " looks blurry (sharpness " + Math.round(sharp) + ", should be at least " + Math.round(SHARP_MIN) + "). The text may not be readable. Take it again?",
                            "Sayfa " + pageNo + " bulanık çıkmış görünüyor (netlik " + Math.round(sharp) + ", en az " + Math.round(SHARP_MIN) + " olmalı). Yazı okunmayabilir. Tekrar çekelim mi?"))
                    .setPositiveButton(t("Take again", "Tekrar çek"), (d, w) -> { hold.delete(); deleteFromGallery(u); shoot(); })
                    .setNegativeButton(t("Send anyway", "Yine de gönder"), (d, w) -> accept(pageNo, hold, sharp))
                    .setCancelable(false).show();
        } else accept(pageNo, hold, sharp);
    }

    void accept(int pageNo, File hold, double sharp) {
        File jpg = new File(queue, hold.getName().replace(".hold", ".jpg"));
        if (!hold.renameTo(jpg)) { showInfo(t("Could not queue the photo, please take it again.", "Sıraya konamadı, tekrar çekin."), true); return; }
        if (page() == pageNo) setPage(pageNo + 1);
        showInfo("✓ " + t("Page " + pageNo + " queued (sharpness " + Math.round(sharp) + "). Next: page " + page() + ".",
                "Sayfa " + pageNo + " sıraya alındı (netlik " + Math.round(sharp) + "). Sıradaki: sayfa " + page() + "."), false);
        wake(); refreshStatus();
    }

    /** Variance of the Laplacian, measured in the middle of a 1000 px copy (so edges, spiral binding and the table don't count). */
    static double sharpness(Bitmap b) {
        float k = 1000f / Math.max(b.getWidth(), b.getHeight());
        Bitmap s = Bitmap.createScaledBitmap(b, Math.max(1, Math.round(b.getWidth() * k)), Math.max(1, Math.round(b.getHeight() * k)), true);
        int w = s.getWidth(), h = s.getHeight();
        int[] px = new int[w * h]; s.getPixels(px, 0, w, 0, 0, w, h);
        if (s != b) s.recycle();
        float[] g = new float[w * h];
        for (int i = 0; i < px.length; i++) { int c = px[i]; g[i] = (((c >> 16) & 255) * 299 + ((c >> 8) & 255) * 587 + (c & 255) * 114) / 1000f; }
        int x0 = (int) (w * .15), x1 = (int) (w * .85), y0 = (int) (h * .2), y1 = (int) (h * .8);
        double sum = 0, sq = 0; long n = 0;
        for (int y = Math.max(1, y0); y < Math.min(h - 1, y1); y++)
            for (int x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) {
                int i = y * w + x;
                double l = g[i - w] + g[i + w] + g[i - 1] + g[i + 1] - 4 * g[i];
                sum += l; sq += l * l; n++;
            }
        if (n == 0) return 0;
        double mean = sum / n;
        return sq / n - mean * mean;
    }

    static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] t = new byte[65536]; int n;
        while ((n = in.read(t)) > 0) o.write(t, 0, n);
        return o.toByteArray();
    }

    void showInfo(String s, boolean warn) {
        if (info == null) return;
        info.setText(s); info.setTextColor(warn ? Color.rgb(153, 27, 27) : Color.rgb(43, 37, 32));
    }

    // ------------------------------------------------------------ sending
    File[] queued() {
        File[] l = queue.listFiles((d, n) -> n.endsWith(".jpg"));
        if (l == null) return new File[0];
        Arrays.sort(l); return l;
    }

    void refreshStatus() {
        if (status == null) return;
        int waiting = queued().length;
        String err = prefs.getString("lastError", null);
        String s = (waiting == 0 ? t("No photos waiting.", "Bekleyen fotoğraf yok.")
                : t("Waiting to be sent: " + waiting + " photo(s)", "Gönderilmeyi bekleyen: " + waiting + " fotoğraf") + (err != null ? "\n(" + err + ")" : ""))
                + "\n" + t("Sent from this phone: ", "Bu telefondan gönderilen: ") + prefs.getInt("sent", 0)
                + (prefs.getInt("serverPages", -1) >= 0 ? "\n" + t("On the server (volume " + prefs.getInt("serverVolume", 1) + "): " + prefs.getInt("serverPages", 0) + " different pages (highest no " + prefs.getInt("serverLast", 0) + ")",
                "Sunucuda (" + prefs.getInt("serverVolume", 1) + ". cilt): " + prefs.getInt("serverPages", 0) + " farklı sayfa (en büyük no " + prefs.getInt("serverLast", 0) + ")") : "");
        status.setText(s);
    }

    void saveServerCounts(SharedPreferences.Editor e, JSONObject c) {
        e.putInt("serverPages", c.optInt("pages", prefs.getInt("serverPages", 0)))
         .putInt("serverLast", c.optInt("last", prefs.getInt("serverLast", 0)))
         .putInt("serverVolume", c.optInt("volume", prefs.getInt("serverVolume", 1)));
        if (c.has("title")) e.putString("title", c.optString("title"));
    }

    void serverStatus() {
        if (token() == null) return;
        new Thread(() -> {
            try {
                JSONObject c = request(server(), "GET", "/api/status", null, null, token());
                if (c.optBoolean("ok")) { SharedPreferences.Editor e = prefs.edit(); saveServerCounts(e, c); e.apply(); main.post(this::refreshStatus); }
            } catch (Exception ignored) { }
        }).start();
    }

    static void wake() { synchronized (LOCK) { LOCK.notifyAll(); } }

    void startSender() {
        synchronized (LOCK) {
            if (sender != null && sender.isAlive()) return;
            final SharedPreferences a = prefs; final File q = queue;
            sender = new Thread(() -> {
                int backoff = 5;
                while (true) {
                    File[] l = q.listFiles((d, n) -> n.endsWith(".jpg"));
                    String tok = a.getString("token", null), srv = a.getString("server", Config.SERVER_URL);
                    if (l == null || l.length == 0 || tok == null) { sleep(60_000); continue; }
                    Arrays.sort(l);
                    File f = l[0];
                    try {
                        String[] p = f.getName().replace(".jpg", "").split("_");
                        int pn = Integer.parseInt(p[0].substring(1));
                        String path = "/api/upload?page=" + pn + "&time=" + p[1] + "&id=" + p[2];
                        byte[] body; try (InputStream in = new FileInputStream(f)) { body = readAll(in); }
                        JSONObject c = request(srv, "POST", path, body, "image/jpeg", tok);
                        if (c.optBoolean("ok")) {
                            f.delete();
                            SharedPreferences.Editor e = a.edit().putInt("sent", a.getInt("sent", 0) + (c.optBoolean("already") ? 0 : 1)).remove("lastError");
                            MainActivity m = active; if (m != null) m.saveServerCounts(e, c);
                            e.apply();
                            backoff = 5;
                        } else if (c.optInt("_code") == 401) {
                            a.edit().remove("token").putString("lastError", c.optString("error")).apply();
                            MainActivity m = active; if (m != null) m.main.post(m::pairScreen);
                        } else if (c.optInt("_code") == 400 || c.optInt("_code") == 413) {
                            // the server will never accept this file: move it aside so it doesn't block the queue
                            f.renameTo(new File(q, f.getName().replace(".jpg", ".rejected")));
                            a.edit().putString("lastError", t("A photo was rejected: ", "Bir fotoğraf reddedildi: ") + c.optString("error")).apply();
                        } else throw new Exception(c.optString("error", "server error"));
                    } catch (Exception e) {
                        a.edit().putString("lastError", t("No internet or the server cannot be reached; will retry automatically", "İnternet yok ya da sunucuya ulaşılamadı; kendiliğinden tekrar denenecek")).apply();
                        MainActivity m = active; if (m != null) m.main.post(m::refreshStatus);
                        sleep(backoff * 1000L); backoff = Math.min(backoff * 2, 120);
                        continue;
                    }
                    MainActivity m = active; if (m != null) m.main.post(m::refreshStatus);
                }
            }, "sender");
            sender.setDaemon(true);
            sender.start();
        }
    }

    static void sleep(long ms) { synchronized (LOCK) { try { LOCK.wait(ms); } catch (InterruptedException ignored) { } } }

    /** Calls the server; returns the JSON reply with the HTTP status in "_code". */
    static JSONObject request(String server, String method, String path, byte[] body, String type, String token) throws Exception {
        if (server == null || server.isEmpty()) throw new Exception(t("no server address", "sunucu adresi yok"));
        HttpURLConnection c = (HttpURLConnection) new URL(server + path).openConnection();
        c.setConnectTimeout(20_000); c.setReadTimeout(120_000); c.setRequestMethod(method);
        if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            c.setDoOutput(true); c.setRequestProperty("Content-Type", type); c.setFixedLengthStreamingMode(body.length);
            try (OutputStream o = c.getOutputStream()) { o.write(body); }
        }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        String s = in == null ? "" : new String(readAll(in), "UTF-8");
        c.disconnect();
        JSONObject j;
        try { j = new JSONObject(s); } catch (Exception e) { j = new JSONObject(); j.put("error", "HTTP " + code); }
        j.put("_code", code);
        return j;
    }
}
