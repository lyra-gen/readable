/**
 * What the notice after an update says, newest first; src/ui/whats-new.ts
 * shows it once. Only for releases with something users should know: a release
 * without an entry updates silently. CHANGELOG.md has every release in full.
 */
export interface Highlight {
	version: string;
	/** One short sentence, after "Readable 0.1.7:". */
	text: string;
	/** Said instead on Apple Silicon, for features only it has. */
	appleSilicon?: string;
}

export const HIGHLIGHTS: Highlight[] = [
	{
		version: '0.1.7',
		text: 'updating Docling now keeps your add-ons.',
		appleSilicon: 'Granite Docling can read poor scans, and equations can be kept as math.',
	},
];
