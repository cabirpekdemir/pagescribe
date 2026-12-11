# Transcript format

`content/transcript.txt` is plain UTF-8 text. It is only the **seed**: the first time the server
starts it is copied into `data/text.json`, and from then on corrections made on the site live in
`data/text.json`. Pages you *add* to `transcript.txt` later are merged in automatically; pages that
already exist are never overwritten, so corrections are safe.

```
=== 1
# CHAPTER ONE
First paragraph of page 1.
Second paragraph of page 1, with an unsure{?} word.

=== 2 !blurry
A page whose photo should be retaken. A word that could not be read: [illegible].

=== 2/1
Page 1 of volume 2 (a second notebook, book or box of letters).
```

| Syntax | Meaning |
| --- | --- |
| `=== N` | Start of page N of volume 1. Photo: `content/pages/pN.jpg` |
| `=== V/N` | Page N of volume V. Photo: `content/pages/vV/pN.jpg` |
| `!blurry` after the page number | Shows a "retake this photo" warning on that page |
| `# text` | A heading (also used as the EPUB table of contents) |
| any other line | One paragraph |
| `word{?}` | Unsure reading, shown in yellow; double-click on the site to accept it |
| `[illegible]` | Could not be read, shown in red; click it and type to replace it |

The Turkish forms `!bulanik` and `[okunamadı]` are accepted too.

Pages are ordered by volume, then by page number. An optional `cover.jpg` in `content/pages/`
is shown in the header.

## Where does the text come from?

Photos uploaded by the phone app land in `PHOTO_DIR/volN/` as `P0001_<time>_<id>.jpg`; the site
shows the newest one of each page when `content/pages/` has no photo for it. Two ways to get text:

- **On the site**, with an AI service and your own API key (see "AI transcription" in the README):
  press **Transcribe** and the model writes the page in this format directly into `data/text.json`.
- **Yourself** — by hand, with OCR for printed books, or with any AI tool — write the result in this
  format in `transcript.txt` (optionally copy the photos to `content/pages/pN.jpg`).

Either way, the people you invited correct the rest on the site.

Tips that worked well in practice:

- Keep the original spelling; let readers fix only reading mistakes.
- Mark doubtful words with `{?}` rather than guessing silently: they become a to-do list.
- Check that the page number written on each photo matches its file name — counters slip.
