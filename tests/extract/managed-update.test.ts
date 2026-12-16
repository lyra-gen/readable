import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, describe, test } from 'node:test';
import { baseAddons, recoverUpdate, replaceInstall } from '../../src/extract/docling/managed/installer';
import type { InstallManifest } from '../../src/extract/docling/managed/installer';
import { ManagedDocling } from '../../src/extract/docling/managed/manager';
import { managedPaths, stagedPaths } from '../../src/extract/docling/managed/paths';
import type { ManagedPaths } from '../../src/extract/docling/managed/paths';
import { DOCLING_VERSION, PYTHON_VERSION, UV_VERSION } from '../../src/extract/docling/managed/release';

/**
 * Updating Docling, with stand-ins for uv and Python, so it runs anywhere in
 * a moment: what is kept, and that a failed, cancelled or interrupted update
 * leaves the old install as it was.
 */

const scratch = mkdtempSync(path.join(os.tmpdir(), 'readable-update-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

function write(file: string, content: string, executable = false): void {
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, content);
	if (executable) chmodSync(file, 0o755);
}
const read = (file: string) => readFileSync(file, 'utf8');
const manifestOf = (paths: ManagedPaths) => JSON.parse(read(paths.manifest)) as InstallManifest;

/** Stands in for the venv's Python: answers the sidecar's `download`, and `-c` with the path of an ffmpeg. */
const PYTHON = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const root = path.resolve(path.dirname(process.argv[1]), '..', '..');
if (process.argv[2] === '-c') { fs.writeFileSync(root + '/wheel-ffmpeg', 'new'); console.log(root + '/wheel-ffmpeg'); process.exit(0); }
const say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
say({ method: 'ready' });
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
	const { id, params } = JSON.parse(line);
	const what = params.addon || 'base';
	const shared = path.resolve(process.env.UV_CACHE_DIR, '..');
	if (fs.existsSync(shared + '/hang-' + what)) { fs.writeFileSync(shared + '/hanging', ''); return; }
	if (fs.existsSync(shared + '/fail-' + what)) return say({ id, error: { code: -1, message: 'no network' } });
	fs.mkdirSync(process.env.HF_HOME, { recursive: true });
	fs.writeFileSync(path.join(process.env.HF_HOME, what), 'new');
	say({ id, result: null });
}).on('close', () => process.exit(0));
`;

const UV = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('uv ${UV_VERSION}');
if (args[0] === 'venv') { const bin = args.at(-1) + '/bin'; fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(bin + '/python', ${JSON.stringify(PYTHON)}, { mode: 0o755 }); }
if (args[0] === 'pip') fs.appendFileSync(path.resolve(process.env.UV_CACHE_DIR, '..', 'pip.log'), args.join(' ') + '\\n');
`;

/** An older install with speech, next to what isn't Docling's. */
function oldInstall(addons = [...baseAddons(), 'speech']): ManagedPaths {
	const paths = managedPaths(path.join(mkdtempSync(path.join(scratch, 'x-')), 'Readable'));
	write(paths.uv, UV, true);
	write(path.join(paths.bin, 'ffmpeg'), 'old');
	write(paths.python, 'old');
	write(path.join(paths.models, 'base'), 'old');
	write(path.join(paths.models, 'stale'), 'old');
	write(path.join(paths.pythons, 'cpython'), 'shared');
	write(path.join(paths.root, 'vaults', 'queue.json'), 'queue');
	write(paths.sidecar, 'old');
	write(paths.manifest, JSON.stringify({ uv: UV_VERSION, docling: '2.138.0', python: PYTHON_VERSION, sidecar: 'old', installedAt: 1, addons }));
	return paths;
}

async function manager(paths: ManagedPaths): Promise<ManagedDocling> {
	const docling = new ManagedDocling({
		paths,
		fullPath: (p) => p,
		options: () => ({
			figures: false,
			ocr: { mode: 'auto', languages: ['en'], engine: 'auto' },
			tableMode: 'accurate',
			equations: false,
			timeoutSec: 60,
			language: '',
			timestamps: true,
			vision: null,
			describePictures: false,
			describeImages: false,
		}),
		devLog: () => undefined,
	});
	await docling.init();
	return docling;
}

function assertUntouched(paths: ManagedPaths): void {
	assert.equal(manifestOf(paths).docling, '2.138.0');
	for (const file of [paths.python, path.join(paths.models, 'base'), path.join(paths.models, 'stale'), path.join(paths.bin, 'ffmpeg')]) {
		assert.equal(read(file), 'old', file);
	}
	assert.equal(existsSync(paths.previous), false);
}

// The stand-ins are scripts with a #! line, which Windows does not run
const skip = process.platform === 'win32' ? 'needs a Unix shell' : false;

void describe('updating Docling', { skip }, () => {
	void test('replaces the old version and keeps its add-ons', async () => {
		const paths = oldInstall();
		const docling = await manager(paths);
		assert.equal(docling.installState.kind, 'outdated');
		assert.equal(docling.needsUpdate, true);

		assert.equal(await docling.install(), true, docling.installFailure ?? '');

		assert.equal(docling.installState.kind, 'installed');
		assert.equal(docling.needsUpdate, false);
		assert.equal(docling.speechInstalled, true);
		assert.equal(manifestOf(paths).docling, DOCLING_VERSION);
		assert.deepEqual(manifestOf(paths).addons, [...baseAddons(), 'speech']);
		assert.match(read(path.join(paths.root, 'pip.log')), /docling\[asr\]/);
		for (const file of ['models/base', 'models/speech', 'bin/ffmpeg']) assert.equal(read(path.join(paths.root, file)), 'new', file);
		for (const gone of [path.join(paths.models, 'stale'), paths.update, paths.previous]) assert.equal(existsSync(gone), false, gone);
		for (const kept of [paths.uv, path.join(paths.pythons, 'cpython'), path.join(paths.root, 'vaults', 'queue.json')]) assert.equal(existsSync(kept), true, kept);
	});

	void test('a failure leaves the old version usable, and trying again finishes', async () => {
		const paths = oldInstall();
		const docling = await manager(paths);
		write(path.join(paths.root, 'fail-speech'), '');

		assert.equal(await docling.install(), false);
		assert.match(docling.installFailure ?? '', /no network/);
		assert.equal(docling.ready, true);
		assert.equal(docling.speechInstalled, true);
		assertUntouched(paths);

		rmSync(path.join(paths.root, 'fail-speech'));
		assert.equal(await docling.install(), true, docling.installFailure ?? '');
		assert.equal(docling.installFailure, null);
		assert.equal(manifestOf(paths).docling, DOCLING_VERSION);
	});

	void test('a cancel leaves the old version usable and no half-finished download', async () => {
		const paths = oldInstall();
		const docling = await manager(paths);
		write(path.join(paths.root, 'hang-base'), '');
		const updating = docling.install();
		while (!existsSync(path.join(paths.root, 'hanging'))) await new Promise((r) => window.setTimeout(r, 20));
		docling.cancelInstall();

		assert.equal(await updating, false);
		assert.equal(docling.installFailure, null);
		assert.equal(docling.ready, true);
		assertUntouched(paths);
		assert.equal(existsSync(paths.update), false);
	});

	void test('an older version takes no new add-on, which would mix two releases', async () => {
		const paths = oldInstall([...baseAddons()]);
		const docling = await manager(paths);
		assert.equal(await docling.installAddon('speech'), false);
		assert.equal(existsSync(path.join(paths.root, 'pip.log')), false);
		assertUntouched(paths);
	});

	void test('a failed add-on leaves Docling usable', async () => {
		const paths = oldInstall([...baseAddons()]);
		const docling = await manager(paths);
		assert.equal(await docling.install(), true, docling.installFailure ?? '');
		write(path.join(paths.root, 'fail-speech'), '');
		assert.equal(await docling.installAddon('speech'), false);
		assert.equal(docling.installState.kind, 'installed');
		assert.equal(docling.speechInstalled, false);
		assert.match(docling.installFailure ?? '', /no network/);
	});

	void test('does not update twice when another vault already did', async () => {
		const paths = oldInstall();
		const [first, second] = [await manager(paths), await manager(paths)];
		assert.equal(await first.install(), true);
		rmSync(path.join(paths.root, 'pip.log'));
		assert.equal(await second.install(), true);
		assert.equal(second.installState.kind, 'installed');
		assert.equal(existsSync(path.join(paths.root, 'pip.log')), false);
	});
});

void describe('an update cut short while replacing the old version', () => {
	/** The new install, complete in `update/`. */
	function staged(paths: ManagedPaths): ManagedPaths {
		const next = stagedPaths(paths);
		for (const file of [next.sidecar, next.python, next.uv, path.join(next.bin, 'ffmpeg'), path.join(next.models, 'base')]) write(file, 'new');
		write(next.manifest, JSON.stringify({ docling: DOCLING_VERSION }));
		return next;
	}

	const ITEMS = ['install.json', 'docling_sidecar.py', 'venv', 'bin', 'models'];

	void test('goes back to the old version, wherever it stopped', async () => {
		// Each rename replaceInstall makes before the manifest lands, in order
		const moves = (paths: ManagedPaths) => [
			[path.join(paths.root, 'install.json'), path.join(paths.previous, 'install.json')],
			...ITEMS.slice(1).flatMap((item) => [
				[path.join(paths.root, item), path.join(paths.previous, item)],
				[path.join(paths.update, item), path.join(paths.root, item)],
			]),
		];
		for (let stop = 0; stop <= 9; stop++) {
			const paths = oldInstall();
			staged(paths);
			mkdirSync(paths.previous, { recursive: true });
			for (const [from, to] of moves(paths).slice(0, stop)) renameSync(from ?? '', to ?? '');
			await recoverUpdate(paths);
			assertUntouched(paths);
			await recoverUpdate(paths);
			assertUntouched(paths);
		}
	});

	void test('keeps the new version once its manifest is in place', async () => {
		const paths = oldInstall();
		await replaceInstall(paths, staged(paths));
		write(path.join(paths.previous, 'install.json'), 'old');
		await recoverUpdate(paths);
		assert.equal(manifestOf(paths).docling, DOCLING_VERSION);
		assert.equal(read(paths.python), 'new');
		assert.equal(existsSync(paths.previous), false);
	});

	void test('puts the old version back when a move fails', async () => {
		const paths = oldInstall();
		const next = staged(paths);
		rmSync(next.models, { recursive: true });
		await assert.rejects(replaceInstall(paths, next), /it was kept/);
		assertUntouched(paths);
	});

	void test('an unfinished update is deleted after a day', async () => {
		const paths = oldInstall();
		staged(paths);
		await recoverUpdate(paths);
		assert.equal(existsSync(paths.update), true);
		const old = Date.now() / 1000 - 25 * 3600;
		utimesSync(paths.update, old, old);
		await recoverUpdate(paths);
		assert.equal(existsSync(paths.update), false);
	});
});
