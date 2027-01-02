# Milestone 3

Status: done, 2027-01-02, except for the check on an 8 GB machine.

Build the model manager, the AI runtime for OCR, and Scan. The [AI section of contracts.md](contracts.md#ai) is the specification.

Done when:

- A scanned PDF becomes a note through "Send to...".
- The same works with the network off, once the model is downloaded and the shell is open.
- A plugin with `ai.ocr` can read a file, and one without it cannot.
- Before the user starts a download, the shell contacts no model host.
- Opening the shell downloads no OCR code.

## Pieces

| # | Piece | Depends on |
|---|---|---|
| 1 | `packages/core`: model store in OPFS, downloads with hash check, accepted licences, the chosen model, `core.models` | |
| 2 | `packages/ai`: worker host, job queue, LiteParse reader, Tesseract and OCRia adapters | |
| 3 | `sdk.ai.ocr`: permission, file access, cancel and progress over the bridge, the plugin action clock, the fake core | 1, 2 |
| 4 | `files.watch` | |
| 5 | `apps/shell`: the model dialog, a Models tab in settings, model size in storage usage | 1 |
| 6 | `apps/scan` | 3, 4 |
| 7 | End-to-end tests, an 8 GB machine, a leak test, the plugin guide | all |

Pieces 1, 2 and 4 can go side by side. Piece 2 carries the risk, so its browser test comes first.

## Rules for the code

- `packages/ai` holds the model list, the workers and the queue. It has no storage and does not import core. It asks for model files through an interface that core implements, like `SyncStore`.
- Only `packages/ai` imports LiteParse and Tesseract. Lint enforces it. Both load with `import()` on the first job.
- A worker makes no network request. Core hands it the files.
- Both models share one reader. LiteParse opens the PDF or image, finds the pages that need reading and writes the markdown. The model only recognises text.
- Tesseract is used through `tesseract.js-core`. `tesseract.js` itself starts its own worker and keeps models in IndexedDB outside core.
- The WASM files come from the shell's own address, like the rest of its code.
- The queue takes its clock and its worker as inputs, so tests can control them.

## Scan

- A list of scans, and a screen for each one with the text of its pages.
- "Scan a file" picks a PDF or a picture. It also takes files dropped on the shell, through its action `extract-text`.
- Progress by page, and a cancel button. Cancelling writes nothing.
- "Send to..." sends the text as `text/markdown`. Text over 1 MB goes as a file.
- "Read again" repeats the scan, for when the user has changed the model. It replaces the pages in one `batch`.
- A page that failed says so in its place.
- There is no editor. Fixing the text is what Notes is for.

## Tests

**Model store.** A wrong hash, a download cut off at each file, a full disk, two tabs downloading the same model, deleting during a job, and a licence that changed.

**Queue.** Jobs from two apps, cancelling a waiting and a running job, a worker that crashes, unloading when idle, and the lock between tabs. These use a fake worker.

**Real models** in Chrome: a small set of pages with known text, covering English, Hindi, a table, a blank page, a rotated page, a PDF with text, a mix of both, a locked PDF and a damaged one. Model files are downloaded once into a cache that git ignores. Each model has a limit for character errors that the test holds it to.

**End to end.** Pick a scanned PDF, accept the download, send the text to Notes, and find it by search. A test server stands in for the model hosts. One test records all requests and finds none to a model host before the download.

## To confirm early

1. LiteParse, Tesseract and OCRia run on files handed to them as bytes. **Confirmed** in Node: one page with English and Hindi text took 0.4 s with Tesseract inside LiteParse, and 2.1 s with OCRia.
2. They do the same in a worker in Chrome, in the built shell with its headers. **Confirmed**, with downloads from GitHub and Hugging Face too.
3. The size of LiteParse is acceptable. Its WASM is 23.5 MB, or 5.6 MB with Brotli. Cloudflare takes files up to 25 MB, so a small growth in a later version would break the deployment.
4. Text that a PDF already has is usable for Hindi. In a PDF printed by Chrome, LiteParse put spaces inside Hindi words, such as "जि समें". **Solved:** the model reads pages with text in Devanagari or a related script.
5. Word boxes from Tesseract give lines in the right order. In one test the last words of two lines changed places. **Solved:** the tests with real models hold each page to a limit for errors.
6. Memory. **After 20 scans in a row** it does not grow. The browser process with the model stays at about 700 MB with Tesseract and 970 MB with OCRia, on an M4 Pro. **An 8 GB machine** has not been tried.

## Left for later

- `embed`, `generate`, the GPU queue and a memory budget for several models: milestone 4.
- A service worker, so the shell opens without a network: milestone 4. Until then, a shell that was opened again needs the network for its first scan.
- More languages for Tesseract.
- Taking a photo with the camera.
