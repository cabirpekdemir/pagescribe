# PageScribe

*[Türkçe](README.tr.md)*

**Turn photographed pages into a transcript that your family, students or volunteers can correct together — page by page, next to the photo.**

PageScribe was first built to digitize a family's handwritten memoir notebooks, but it works for
anything with pages: diaries and notebooks, old manuscripts, printed historical books, letters, ledgers, archive
boxes.

![Reading view](docs/screenshots/reading-view.png)

## What it does

- **Phone capture app (Android).** Photograph pages with the phone's own camera. The page number
  goes up by itself after each shot, blurry photos are detected and you are asked to retake them,
  and photos wait in a queue on the phone until there is internet. The phone is linked to the site
  with a one-time 8-letter pairing code — no passwords on the phone.
- **Server.** A single Node.js file with **no dependencies**. Receives the photos, keeps them per
  volume (notebook 1, notebook 2, …), and serves the transcript site.
- **Editable transcript site.** Google sign-in with an allow-list. One page per screen: the photo on
  the left, the text on the right. Click and type to correct; changes save automatically. Unsure
  words are yellow, unreadable places red; a page strip shows where work is left. Every change is
  logged (who, when, before, after).
- **Export.** Download the corrected text as **EPUB** (e-book), **PDF of the page photos**, a
  **print view for a text PDF** (your browser's "Save as PDF"), or **plain text**. Options: keep or
  remove the unsure/illegible markers, include page photos, show page numbers, choose a page range.
- **AI transcription with your own key (optional).** Pick a service — Anthropic (Claude), OpenAI,
  Google Gemini, OpenRouter, or any OpenAI-compatible API, including a local model — paste your
  own API key, and press **Transcribe** for one page or for every page without text. You pay the
  service directly; nothing is sent until you press the button. See
  [AI transcription](#5-ai-transcription-bring-your-own-key).
- **Optional cloud copy.** A small rclone script copies uploaded photos to Google Drive or any other
  storage.

You can also transcribe the photos yourself (by hand, with OCR, or with any tool) in a simple text
format; people correct it on the site either way. See [docs/FORMAT.md](docs/FORMAT.md).

| Export options | Phone pairing |
| --- | --- |
| ![Export](docs/screenshots/export.png) | ![Phone page](docs/screenshots/phone-pairing.png) |

<p align="center"><img src="docs/screenshots/phone-camera.png" width="270" alt="Android camera app"><br><em>The Android camera app right after a shot: sharpness score, preview, upload queue. It follows the phone's language (Turkish here).</em></p>

## Try it locally (2 minutes)

Needs Node.js 18 or newer.

```bash
git clone https://github.com/cabirpekdemir/pagescribe.git
cd pagescribe
LOCAL_DEV=1 node server.mjs
```

Open <http://127.0.0.1:5160/scribe/>. `LOCAL_DEV=1` skips sign-in and makes you admin; the server
refuses to start in this mode unless it listens on localhost. The three demo pages live in
`content/`; your corrections go to `data/`.

## Set up on a server

### 1. Files and configuration

```bash
sudo mkdir -p /opt/pagescribe && sudo cp -r server.mjs content scripts /opt/pagescribe/
sudo cp .env.example /etc/pagescribe.env && sudo nano /etc/pagescribe.env
```

All settings are environment variables; [.env.example](.env.example) explains each one. The
important ones: `PUBLIC_ORIGIN`, `BASE_PATH`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `SITE_TITLE`,
`UI_LANG` (`en` or `tr`).

Put your own material in `content/`: `transcript.txt` and the page photos as `pages/p1.jpg`,
`pages/p2.jpg`, … (remove the demo pages first).

### 2. Run it as a service

A hardened systemd unit is in [deploy/pagescribe.service](deploy/pagescribe.service):

```bash
sudo useradd --system --home /opt/pagescribe --shell /usr/sbin/nologin pagescribe
sudo mkdir -p /opt/pagescribe/data && sudo chown -R pagescribe /opt/pagescribe/data /opt/pagescribe/content
sudo cp deploy/pagescribe.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now pagescribe
```

### 3. nginx (HTTPS)

Add the block from [deploy/nginx.conf.example](deploy/nginx.conf.example) to your HTTPS site
(for example after `certbot --nginx`). It forwards `/scribe/` to the server, passes the visitor's
IP (used for the sign-in rate limit) and allows 25 MB uploads for page photos.

### 4. Google sign-in

1. Open the [Google Cloud console](https://console.cloud.google.com/apis/credentials) → create a
   project → **OAuth consent screen**: user type *External*, fill in the app name and your e-mail.
   No sensitive scopes are needed (only the basic profile and e-mail).
2. **Credentials → Create credentials → OAuth client ID → Web application.**
3. Under **Authorized JavaScript origins** add your `PUBLIC_ORIGIN`, e.g. `https://example.com`
   (and `http://localhost:5160` if you want to test sign-in locally). No redirect URI is needed.
4. Copy the Client ID into `GOOGLE_CLIENT_ID`.
5. Put your own address in `ADMIN_EMAILS`. Invite others on the site under **People**.

The server verifies Google's signed ID token itself (signature, audience, expiry, verified e-mail)
and then uses its own signed session cookie. Removing someone from the list signs them out at once.

### 5. AI transcription (bring your own key)

Open **Transcribe → AI settings** on the site (admins only):

1. Choose a service: **Anthropic (Claude)**, **OpenAI**, **Google Gemini**, **OpenRouter**, or
   **Other (OpenAI-compatible)** with its base URL — for example a local model served by Ollama
   or LM Studio (`http://127.0.0.1:11434/v1`).
2. Create an API key in that service's console, add credit there, and paste the key.
3. Press **Save and test the key**: it checks the key and fills in the list of models. Pick a model
   that can read images (defaults: `claude-opus-5-5` for Anthropic, `gemini-flash-latest` for
   Gemini; for the others choose one from the list).
4. Optionally add instructions for the model, e.g. the language and age of the material.

Then, on **Transcribe**, press **Transcribe** next to a page or **Transcribe the N pages without
text**. Pages are read one at a time, each as a single request billed to your key. The result goes
into the site in the usual format (headings, `{?}` for unsure words, `[illegible]`), ready to be
corrected. A page that already has text is never sent again unless you press **Transcribe again**;
the old text stays in `history.jsonl`.

The key is stored in `data/ai.json` (file mode 0600), is never shown back on the page (only its
last four characters), and is sent only to the service you chose. Instead of the page you can set
`AI_PROVIDER`, `AI_API_KEY` and `AI_MODEL` in the environment. With Claude models that support it,
PageScribe turns on server-side refusal fallback, so a page declined by one model is retried by
another inside the same request.

### 6. Backups

Back up `data/` — it holds every correction (`text.json`), the full edit history
(`history.jsonl`), the allow-list, the paired phones and the AI settings (`ai.json`, which holds
your API key: keep backups private). Photos uploaded by phones are in
`data/photos/` unless you set `PHOTO_DIR`; [scripts/drive-sync.sh](scripts/drive-sync.sh) can
copy them to cloud storage every few minutes.

## The Android app

The app is plain Java with no libraries and is built **without Gradle**, only with the Android
command-line tools (JDK 17, `build-tools`, one `platforms/android-NN`).

```bash
cd android
SERVER_URL=https://example.com/scribe ./build.sh
```

- `SERVER_URL` is only pre-filled on the pairing screen; people can type another address in the app.
- The APK is written to `content/camera.apk`; admins see a download link on the site's **Phone**
  page. Install it on Android 10 or newer (allow "unknown sources").
- The first build creates a signing key: `android/signing.keystore` and `android/signing.pass`.
  **Keep them safe and never commit them.** Android only installs updates signed with the same key.
- Change the package name `com.example.pagescribe` (in `AndroidManifest.xml`, the source folder and
  `build.sh`) before you distribute your own build.
- See `build.sh` for `JAVA_HOME`, `ANDROID_HOME` and other settings.

To pair: on the site open **Phone → Create a new pairing code**, then type the server address and
the code into the app. Only a hash of the phone's token is stored on the server; you can disconnect
a phone from the same page. When you move on to the next notebook or book, change the **volume** on
the Phone page and set the app's page number back to 1.

## Privacy and security notes

- All pages send `noindex`; nothing is public without signing in. The phone upload endpoints only
  accept a paired device's token and only JPEG files.
- Keep `data/`, your real `content/`, `.env` and the Android signing key out of git (see
  `.gitignore`). If you publish a fork, do not include the material you are transcribing unless you
  have the right to.
- The interface is in English and Turkish (`UI_LANG`). Adding a language means adding one block to
  `STR` in `server.mjs` and the `t()` calls in `MainActivity.java`.

## License

[MIT](LICENSE). You may use, change and redistribute PageScribe, also commercially, as long as the
copyright notice and the license text stay with every copy — that is the attribution requirement.

**Why MIT and not AGPL?** Both are open source. MIT is short and permissive: anyone can build on
the code, including in closed products, as long as they keep the notice. AGPL adds "copyleft":
anyone who runs a modified version *as a website for others* must publish their changes under AGPL
too. AGPL protects against someone turning the project into a closed paid service; MIT gives the
widest reuse — archives, schools, families and small projects can adopt it without legal worries.
PageScribe is small, self-hosted tooling meant to be adopted widely, so MIT fits better.

## Contributing

Issues and pull requests are welcome. Please keep the "no dependencies" rule for the server and the
"no Gradle" rule for the app — they are what makes PageScribe easy to run on a small server or an
old laptop.
