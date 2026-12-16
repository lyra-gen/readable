# Changelog

What changed for people who use Readable, newest first. Each section becomes the notes of its [GitHub release](https://github.com/lyra-gen/readable/releases).

## 0.1.7

**New**
- Granite Docling, IBM's document model, can read scanned pages and images: **Settings → Readable → Extraction → Documents → OCR engine**. It is slower than the other engines, but better with poor scans. Apple Silicon only; adds about 1.5 GB.
- Equations in documents can be written as LaTeX, which Obsidian shows as math: turn on **Equations** on the same page. Apple Silicon only; adds about 1 GB.
- After an update, Readable says once what is new.

**Updating Docling**
- This release comes with Docling 2.158. The version you have keeps working until you press **Update** under **Extraction → Docling**.
- Updating now keeps your add-ons, such as speech. Before, they had to be installed again.
- A failed or cancelled update leaves the version you had in place. The new one is completed first, so it needs free space for both.

**Fixes**
- When an add-on fails to install, Docling stays usable without restarting Obsidian.

## 0.1.6

- Reads old Office files (.doc, .xls, .ppt and their templates). With LibreOffice installed they all work automatically; on a Mac without it, .doc files are read with the built-in textutil.

## 0.1.5

**Fixes**
- When a PDF has no text, the message now matches your OCR setting. With OCR on Automatic, the default, scanned pages are already read, so finding nothing means the pages are probably blank; the message says so instead of suggesting OCR. If you can see text in the file, it suggests OCR on Every page.

## 0.1.4

- No changes to how Readable works, only to how it is built.

## 0.1.3

- No changes to how Readable works, only to how it is built.

## 0.1.2

First public release.

**Fixes**
- **Remove** under Extraction → Docling now deletes only Docling. Before, it also deleted Readable's own AI, its downloaded models and every vault's queue.

**New**
- The README discloses every service Readable downloads from, what it keeps outside the vault and the programs it runs.
