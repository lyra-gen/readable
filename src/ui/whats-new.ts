import type { App } from 'obsidian';
import { HIGHLIGHTS } from './highlights';
import type { Highlight } from './highlights';
import { noticeWithAction } from './notices';
import type { Action } from './notices';

/**
 * The notice after Readable updates: one sentence, a link to the changelog,
 * and Update Docling when the installed one is older. Shown once per version
 * that has a highlight, on each computer and vault, and never to someone who
 * has just installed Readable.
 */

/** In Obsidian's per-device storage, not data.json: that syncs, and Docling is installed per computer. */
const LAST_VERSION_KEY = 'readable-last-version';

const RELEASES_URL = 'https://github.com/lyra-gen/readable/releases';

export function compareVersions(a: string, b: string): number {
	const [x, y] = [a, b].map((v) => v.split('.').map(Number));
	for (let i = 0; i < 3; i++) {
		const diff = (x?.[i] ?? 0) - (y?.[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/** The newest highlight this update brought; null when there is nothing to say. `last` is null before 0.1.7, which first recorded it. */
export function highlightFor(last: string | null, current: string, highlights: Highlight[] = HIGHLIGHTS): Highlight | null {
	return highlights.find((h) => compareVersions(h.version, current) <= 0 && (last === null || compareVersions(h.version, last) > 0)) ?? null;
}

export interface WhatsNewDeps {
	/** The running plugin's version. */
	version: string;
	/** Docling is installed. Without it this is a new user, or one who is being asked to install it. */
	doclingReady: boolean;
	doclingNeedsUpdate: () => boolean;
	updateDocling: () => void;
}

export function showWhatsNew(app: App, deps: WhatsNewDeps): void {
	const last: unknown = app.loadLocalStorage(LAST_VERSION_KEY);
	if (last === deps.version) return;
	app.saveLocalStorage(LAST_VERSION_KEY, deps.version);
	const highlight = deps.doclingReady ? highlightFor(typeof last === 'string' ? last : null, deps.version) : null;
	if (!highlight) return;
	const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
	const text = (appleSilicon && highlight.appleSilicon) || highlight.text;
	const actions: Action[] = [{ label: "What's new", keepOpen: true, run: () => void window.open(RELEASES_URL) }];
	if (deps.doclingNeedsUpdate()) actions.push({ label: 'Update Docling', run: deps.updateDocling });
	noticeWithAction(`Readable ${highlight.version}: ${text}`, actions, 0);
}
