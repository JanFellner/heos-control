import fs from "node:fs";
import path from "node:path";

import { DEFAULT_SETTINGS, IPersistedState, defaultAutomation } from "./model.js";

/**
 * Loads and saves the persisted state (state.json in the data directory).
 * Writes are debounced and atomic (temp file + rename).
 */
export class StateStore {
	public readonly state: IPersistedState;
	private readonly file: string;
	private timer?: NodeJS.Timeout;

	public constructor(dataDirectory: string, private readonly onError: (msg: string) => void) {
		this.file = path.join(dataDirectory, "state.json");
		this.state = this.load();
	}

	private load(): IPersistedState {
		let raw: Partial<IPersistedState> = {};
		try {
			raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<IPersistedState>;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "ENOENT")
				this.onError(`state.json not readable, starting empty: ${(e as Error).message}`);
		}
		const devices = raw.devices ?? {};
		// Older files may miss fields of newer versions
		for (const d of Object.values(devices))
			d.automation = { ...defaultAutomation(), ...d.automation };
		return {
			settings: { ...DEFAULT_SETTINGS, ...raw.settings },
			devices,
			profiles: raw.profiles ?? {},
			activeProfileId: raw.activeProfileId ?? null,
		};
	}

	/** Schedules a save */
	public save(): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.flush(), 300);
	}

	/** Writes immediately (used on shutdown) */
	public flush(): void {
		clearTimeout(this.timer);
		try {
			fs.mkdirSync(path.dirname(this.file), { recursive: true });
			const tmp = this.file + ".tmp";
			fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
			fs.renameSync(tmp, this.file);
		} catch (e) {
			this.onError(`Saving failed: ${(e as Error).message}`);
		}
	}
}
