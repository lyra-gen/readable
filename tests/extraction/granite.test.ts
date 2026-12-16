/**
 * Granite Docling as the OCR engine, and the equations add-on, through the
 * real sidecar. equations-en.pdf has one equation per page: page 1 has a text
 * layer, page 2 is a scan, so the equations in the note show which reader
 * took which page. Skips without the add-ons (Apple Silicon only).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import content from '../fixtures/content.json';
import { extract, found, managedDocling } from '../support/extraction';
import type { Extracted } from '../support/extraction';
import type { OcrOptions } from '../../src/extract/docling/options';

const TIMEOUT_MS = 10 * 60_000;
const granite: OcrOptions = { mode: 'auto', languages: ['en', 'ru'], engine: 'granite' };

type Options = NonNullable<Parameters<typeof managedDocling>[1]>;

/** LaTeX of the digital page's sum and of the scanned page's integral. */
const DIGITAL = /\$\$.*\\sum.*\$\$/;
/** The whole of it: cropped to what OCR reads, it lost everything left of the fraction, and the root. */
const SCANNED = /\$\$S.*\\int.*\\sqrt.*\$\$/;

void describe('Granite Docling and equations', () => {
	const cases: { name: string; options: Options; digital: boolean; scanned: boolean }[] = [
		{ name: 'Granite reads the scanned page only', options: { ocr: granite }, digital: false, scanned: true },
		{ name: 'every page: Granite reads both', options: { ocr: { ...granite, mode: 'all' } }, digital: true, scanned: true },
		{ name: 'OCR off: Granite reads nothing', options: { ocr: { ...granite, mode: 'off' } }, digital: false, scanned: false },
		{ name: 'equations on, usual OCR: both pages', options: { equations: true }, digital: true, scanned: true },
		{ name: 'both on', options: { ocr: granite, equations: true }, digital: true, scanned: true },
	];
	for (const c of cases) {
		void test(c.name, { timeout: TIMEOUT_MS }, async (t) => {
			const { docling, skip } = await managedDocling({}, c.options);
			try {
				if (skip) return t.skip(skip);
				if (c.options.ocr && !docling.addonInstalled('granite')) return t.skip('Granite Docling is not installed');
				if (c.options.equations && !docling.addonInstalled('equations')) return t.skip('the equations add-on is not installed');
				const out = await extract(docling, 'equations-en.pdf');
				assert.equal(out.result.status, 'extracted', detail(out));
				assert.equal(DIGITAL.test(out.markdown), c.digital, `equation on the digital page${detail(out)}`);
				assert.equal(SCANNED.test(out.markdown), c.scanned, `equation on the scanned page${detail(out)}`);
				assert.ok(out.text.includes('weighted mean'), `page 1 text${detail(out)}`);
				if (c.options.ocr?.mode !== 'off') assert.ok(out.text.indexOf('smoothing integral') > out.text.indexOf('weighted mean'), `pages in order${detail(out)}`);
			} finally {
				docling.dispose();
			}
		});
	}

	void test('the empty back of a scanned page adds nothing', { timeout: TIMEOUT_MS }, async (t) => {
		const { docling, skip } = await managedDocling({}, { ocr: granite });
		try {
			if (skip) return t.skip(skip);
			if (!docling.addonInstalled('granite')) return t.skip('Granite Docling is not installed');
			const front = await extract(docling, 'pdf-scan-en.pdf');
			const both = await extract(docling, 'scan-blank-en.pdf');
			assert.equal(both.text.trim(), front.text.trim(), detail(both));
		} finally {
			docling.dispose();
		}
	});

	for (const file of ['pdf-scan-ru.pdf', 'photo-ru.jpg', 'photo-en.heic']) {
		void test(`Granite reads ${file}`, { timeout: TIMEOUT_MS }, async (t) => {
			const { docling, skip } = await managedDocling({}, { ocr: granite });
			try {
				if (skip) return t.skip(skip);
				if (!docling.addonInstalled('granite')) return t.skip('Granite Docling is not installed');
				const out = await extract(docling, file);
				const keywords = content[file.includes('-ru') ? 'ru' : 'en'].keywords;
				assert.ok(found(out.text, keywords).length >= keywords.length - 1, detail(out));
				assert.match(out.markdown, /^\|.*\|$/m, `a Markdown table${detail(out)}`);
			} finally {
				docling.dispose();
			}
		});
	}
});

function detail(out: Extracted): string {
	return `\n--- markdown ---\n${out.markdown}\n--- log ---\n${out.log.join('\n')}`;
}
