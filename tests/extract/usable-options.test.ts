import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { usableOptions } from '../../src/extract/docling/managed/extractor';
import type { ManagedOptions } from '../../src/extract/docling/managed/manager';

const options: ManagedOptions = {
	figures: false,
	ocr: { mode: 'auto', languages: ['en'], engine: 'granite' },
	tableMode: 'accurate',
	equations: true,
	timeoutSec: 600,
	language: '',
	timestamps: true,
	vision: null,
	describePictures: false,
	describeImages: false,
};

void describe('options this machine can serve', () => {
	void test('kept when the add-ons are installed', () => {
		assert.deepEqual(usableOptions(options, () => true), { options, warnings: [] });
	});

	void test('without the add-ons, files are still read: the automatic engine, no equations, a warning for each', () => {
		const { options: usable, warnings } = usableOptions(options, () => false);
		assert.equal(usable.ocr.engine, 'auto');
		assert.equal(usable.equations, false);
		assert.equal(warnings.length, 2);
		assert.equal(options.ocr.engine, 'granite', 'the settings themselves are unchanged');
	});

	void test('OCR off needs no engine, so nothing is said about it', () => {
		const { warnings } = usableOptions({ ...options, equations: false, ocr: { ...options.ocr, mode: 'off' } }, () => false);
		assert.deepEqual(warnings, []);
	});
});
