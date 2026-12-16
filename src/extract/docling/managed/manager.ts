import type { Extractor } from '../../types';
import { errorMessage, isAbort } from '../../../core/errors';
import type { DoclingCommonOptions } from '../options';
import { ManagedDoclingExtractor } from './extractor';
import { addonsOf, ensureSidecarScript, install, installAddon, InstallError, missingBaseAddons, readManifest, recoverUpdate, refreshSidecar, sameRelease, uninstall, update } from './installer';
import type { AddonId, DownloadModels, InstallManifest, InstallStep } from './installer';
import { managedPaths } from './paths';
import type { ManagedPaths } from './paths';
import { DoclingSidecar, SidecarExited } from './sidecar';

export type InstallState =
	| { kind: 'checking' }
	| { kind: 'missing' }
	/** Installed by an older plugin version; still usable until updated. */
	| { kind: 'outdated'; manifest: InstallManifest }
	| { kind: 'installed'; manifest: InstallManifest }
	| { kind: 'installing'; step: InstallStep; detail?: string }
	| { kind: 'failed'; message: string };

/** Pictures are written to files for the pipeline to attach. */
export interface ManagedOptions extends DoclingCommonOptions {
	/** Whisper language code, or '' to detect. */
	language: string;
	/** Keep `[mm:ss]` segment markers in transcripts. */
	timestamps: boolean;
	/** The model server and vision model for descriptions; null when none is set. */
	vision: { url: string; apiKey: string | null; model: string; prompt: string } | null;
	/** Describe pictures inside documents. */
	describePictures: boolean;
	/** Describe standalone images. */
	describeImages: boolean;
}

export interface ManagedDoclingDeps {
	/** Vault-relative path → absolute path on disk. */
	fullPath: (vaultPath: string) => string;
	options: () => ManagedOptions;
	/** Runs before a job reads its options: a chance to start what they refer to (the built-in model server). */
	prepare?: () => Promise<void>;
	/** Sidecar stderr and install output, for the dev log. */
	devLog: (line: string) => void;
	/** Where LibreOffice is, for old Office files; `findLibreOffice` unless a test stands in. */
	findLibreOffice?: () => Promise<string | null>;
	/** Where Docling lives; Readable's app-data folder unless a test stands in. */
	paths?: ManagedPaths;
}

const IDLE_MS = 10 * 60_000;
/** Imports torch and Docling; slow on a cold disk. */
const START_TIMEOUT_MS = 180_000;

/**
 * Docling installed and run by Readable: install state, the sidecar
 * process, and the Extractor the queue uses. The plugin creates one at load;
 * the install controls (src/ui/docling-install.ts) call install, installAddon
 * and remove, and they and the settings redraw through onChange. An install
 * from an older plugin version stays usable (`outdated`) until updated. An
 * update keeps the add-ons and leaves the old install whole until the new one
 * is complete; one that only lacks newer base add-ons adds them in place.
 * When either fails or is cancelled, Docling goes back to what it was. Each
 * install stops the running sidecar first and fetches models with one of its
 * own, the only kind that may use the network.
 */
export class ManagedDocling {
	readonly paths: ManagedPaths;
	readonly sidecar: DoclingSidecar;
	readonly extractor: Extractor;
	private state: InstallState = { kind: 'checking' };
	private installAbort: AbortController | null = null;
	private failure: string | null = null;
	private readonly listeners = new Set<() => void>();

	constructor(private readonly deps: ManagedDoclingDeps) {
		this.paths = deps.paths ?? managedPaths();
		this.sidecar = this.createSidecar(this.paths, false);
		this.extractor = new ManagedDoclingExtractor(this, deps);
	}

	/** Reads install.json. Call once at load. */
	async init(): Promise<void> {
		await recoverUpdate(this.paths).catch((error: unknown) => this.deps.devLog(`[install] ${errorMessage(error)}`));
		const manifest = await readManifest(this.paths);
		if (!manifest) return this.setState({ kind: 'missing' });
		const fresh = await refreshSidecar(this.paths, manifest).catch(() => manifest);
		const current = sameRelease(fresh) && missingBaseAddons(fresh).length === 0;
		this.setState(current ? { kind: 'installed', manifest: fresh } : { kind: 'outdated', manifest: fresh });
	}

	get installState(): InstallState {
		return this.state;
	}

	/** Usable now: installed, possibly by an older version. */
	get ready(): boolean {
		return this.manifest !== null;
	}

	/** Installed with another release's Docling. Add-ons are pinned to this release's, so it updates before taking new ones. */
	get needsUpdate(): boolean {
		const manifest = this.manifest;
		return manifest !== null && !sameRelease(manifest);
	}

	/** The installed add-ons; none when Docling is not usable. */
	get addons(): AddonId[] {
		const manifest = this.manifest;
		return manifest ? addonsOf(manifest) : [];
	}

	/** Why the last install, update or add-on failed; null when it did not. */
	get installFailure(): string | null {
		return this.failure;
	}

	/** The speech add-on is installed, so audio and video can be transcribed. */
	get speechInstalled(): boolean {
		return this.addonInstalled('speech');
	}

	addonInstalled(addon: AddonId): boolean {
		return this.addons.includes(addon);
	}

	/** Adds an add-on to an existing install of this release; resolves true when done. */
	async installAddon(addon: AddonId): Promise<boolean> {
		const manifest = this.manifest;
		if (!manifest || this.needsUpdate) return false;
		return this.runInstall((signal) => installAddon(this.paths, manifest, addon, this.progress, this.downloadModels(signal), signal));
	}

	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Installs or updates. Resolves true when Docling is ready. */
	async install(): Promise<boolean> {
		if (this.state.kind === 'installing') return false;
		// Another open vault may have updated the shared install meanwhile
		if (this.state.kind === 'outdated') await this.init();
		const manifest = this.manifest;
		if (!manifest) return this.runInstall((signal) => install(this.paths, this.progress, this.downloadModels(signal), signal));
		if (this.state.kind === 'installed') return true;
		if (sameRelease(manifest)) return this.addBaseAddons(manifest);
		return this.runInstall((signal) =>
			update(this.paths, manifest, this.progress, this.downloadModels(signal), () => this.sidecar.shutdown(), signal),
		);
	}

	/** An update that only adds base add-ons newer than the install: their packages, in place. None has models. */
	private addBaseAddons(manifest: InstallManifest): Promise<boolean> {
		return this.runInstall(async (signal) => {
			let updated = manifest;
			for (const addon of missingBaseAddons(manifest)) {
				updated = await installAddon(this.paths, updated, addon, this.progress, this.downloadModels(signal), signal);
			}
			return updated;
		});
	}

	private readonly progress = (step: InstallStep, detail?: string): void => this.setState({ kind: 'installing', step, detail });

	/** A sidecar per download, so each one sees the packages just installed. */
	private downloadModels(signal: AbortSignal): DownloadModels {
		return async (paths, addon) => {
			const { ocr } = this.deps.options();
			// OCR models are fetched for the languages set now; RapidOCR has one for each. The engine
			// chosen in settings may be an add-on that isn't there, so the base install uses what it has
			const params = addon ? { addon, ocr: { ...ocr, mode: 'auto' } } : { ocr: { ...ocr, engine: 'auto' } };
			const sidecar = this.createSidecar(paths, true);
			try {
				await sidecar.request('download', params, { signal });
			} finally {
				if (signal.aborted) sidecar.kill();
				await sidecar.shutdown();
			}
		};
	}

	private createSidecar(paths: ManagedPaths, online: boolean): DoclingSidecar {
		return new DoclingSidecar(paths, {
			onStderr: (line) => this.deps.devLog(`[docling] ${line}`),
			onStateChange: () => this.emit(),
			idleMs: IDLE_MS,
			startTimeoutMs: START_TIMEOUT_MS,
			online: () => online,
			beforeSpawn: () => ensureSidecarScript(paths),
		});
	}

	cancelInstall(): void {
		this.installAbort?.abort();
	}

	/** Stops the sidecar and deletes everything Readable installed. */
	async remove(): Promise<void> {
		this.cancelInstall();
		this.sidecar.kill();
		await uninstall(this.paths);
		this.setState({ kind: 'missing' });
	}

	dispose(): void {
		this.cancelInstall();
		this.sidecar.dispose();
		this.listeners.clear();
	}

	/** The install manifest when Docling is usable (installed or outdated). */
	private get manifest(): InstallManifest | null {
		return this.state.kind === 'installed' || this.state.kind === 'outdated' ? this.state.manifest : null;
	}

	/**
	 * Runs an install step with the sidecar stopped and cancel wired up.
	 * Success sets `installed`. Otherwise an install that was there before
	 * still is, so its state returns; without one it is `missing` after a
	 * cancel, `failed` after an error.
	 */
	private async runInstall(work: (signal: AbortSignal) => Promise<InstallManifest>): Promise<boolean> {
		const before = this.state;
		const abort = new AbortController();
		this.installAbort = abort;
		this.failure = null;
		this.setState({ kind: 'installing', step: 'prepare' });
		try {
			await this.sidecar.shutdown();
			const manifest = await work(abort.signal);
			this.setState({ kind: 'installed', manifest });
			return true;
		} catch (error) {
			const cancelled = isAbort(error);
			if (!cancelled) {
				this.failure = errorMessage(error);
				if (error instanceof InstallError && error.detail) this.deps.devLog(`[install] ${error.detail}`);
				if (error instanceof SidecarExited && error.stderrTail) this.deps.devLog(`[install] ${error.stderrTail}`);
			}
			if (before.kind === 'installed' || before.kind === 'outdated') this.setState(before);
			else this.setState(this.failure === null ? { kind: 'missing' } : { kind: 'failed', message: this.failure });
			return false;
		} finally {
			this.installAbort = null;
		}
	}

	private setState(state: InstallState): void {
		this.state = state;
		this.emit();
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}
}
