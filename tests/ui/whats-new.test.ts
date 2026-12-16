import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { HIGHLIGHTS } from '../../src/ui/highlights';
import { compareVersions, highlightFor } from '../../src/ui/whats-new';

const read = (file: string) => readFileSync(file, 'utf8');
const json = (file: string) => JSON.parse(read(file)) as Record<string, string>;

void describe('the notice after an update', () => {
	const highlights = [
		{ version: '0.1.10', text: 'ten.' },
		{ version: '0.1.7', text: 'seven.' },
	];

	void test('shows a highlight once, to people coming from an older version', () => {
		assert.equal(highlightFor('0.1.6', '0.1.7', highlights)?.text, 'seven.');
		assert.equal(highlightFor('0.1.7', '0.1.7', highlights), null);
		assert.equal(highlightFor(null, '0.1.7', highlights)?.text, 'seven.', 'versions before 0.1.7 recorded nothing');
	});

	void test('is silent for a release without one, but not for those who skipped one that had it', () => {
		assert.equal(highlightFor('0.1.7', '0.1.8', highlights), null);
		assert.equal(highlightFor('0.1.6', '0.1.8', highlights)?.text, 'seven.');
	});

	void test('compares versions as numbers and says only the newest', () => {
		assert.ok(compareVersions('0.1.10', '0.1.9') > 0);
		assert.equal(highlightFor('0.1.6', '0.1.10', highlights)?.text, 'ten.');
	});

	void test('says nothing about a version not running yet, or after going back', () => {
		assert.equal(highlightFor('0.1.5', '0.1.6', highlights), null);
		assert.equal(highlightFor('0.1.10', '0.1.8', highlights), null);
	});
});

void describe('a release', () => {
	const { version } = json('manifest.json');
	const sections = [...read('CHANGELOG.md').matchAll(/^## (.+)$/gm)].map((m) => m[1]);

	void test('has a changelog section, the newest first', () => {
		assert.ok(version && sections.includes(version), `CHANGELOG.md needs "## ${version}"`);
		assert.deepEqual(sections, [...sections].sort((a, b) => compareVersions(b ?? '', a ?? '')));
	});

	void test('has the same version everywhere', () => {
		assert.equal(json('package.json').version, version);
		assert.ok(version && version in json('versions.json'));
	});

	void test('has highlights that are short, newest first and in the changelog', () => {
		const versions = HIGHLIGHTS.map((h) => h.version);
		assert.deepEqual(versions, [...versions].sort((a, b) => compareVersions(b, a)));
		for (const h of HIGHLIGHTS) {
			assert.ok(sections.includes(h.version), `CHANGELOG.md needs "## ${h.version}"`);
			for (const text of [h.text, h.appleSilicon ?? h.text]) assert.match(text, /^.{10,90}\.$/);
		}
	});
});
