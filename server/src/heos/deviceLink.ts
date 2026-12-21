import { HeosConnection, HeosParams } from "./heosConnection.js";
import { IDevice, IDeviceRuntime, IHeosPlayer, IInput, INowPlaying, PlayState, clampVolume, emptyRuntime } from "./model.js";

/** What a DeviceLink needs from its owner */
export interface IDeviceLinkOwner {
	getDevice(id: string): IDevice | undefined;
	findDeviceIdForPlayer(p: IHeosPlayer): string | undefined;
	upsertPlayers(players: IHeosPlayer[]): void;
	reconnectMs(): number;
	log(message: string, level?: "info" | "warn" | "error"): void;
	onLinkOnline(link: DeviceLink, reason: "startup" | "poweron"): void;
	onLinkOffline(link: DeviceLink): void;
	notifyState(link: DeviceLink): void;
}

const PLAY_STATES: PlayState[] = ["play", "pause", "stop"];

/**
 * Keeps one CLI connection to one device while it is powered.
 *
 * While offline it tries to connect every reconnect interval (or immediately on kick(), e.g. after an
 * SSDP alive message). The first successful connect after a failed attempt counts as power-on and
 * triggers the automation. A connection that already works on the very first attempt counts as
 * "startup" (the device was on before the service started).
 */
export class DeviceLink {
	public readonly rt: IDeviceRuntime = emptyRuntime();
	/** Incremented to abort a running automation */
	public automationToken = 0;
	private conn?: HeosConnection;
	private connecting = false;
	private firstAttemptDone = false;
	private stopped = false;
	private timer?: NodeJS.Timeout;
	private hbTimer?: NodeJS.Timeout;
	private pollTimer?: NodeJS.Timeout;

	public constructor(private readonly owner: IDeviceLinkOwner, public readonly id: string) {}

	/** The persisted device of this link */
	public get dev(): IDevice | undefined {
		return this.owner.getDevice(this.id);
	}

	public get online(): boolean {
		return this.rt.connection === "online";
	}

	public start(): void {
		this.schedule(0);
	}

	/** Stops reconnecting and closes the connection (device removed) */
	public stop(): void {
		this.stopped = true;
		clearTimeout(this.timer);
		this.automationToken++;
		this.conn?.close();
	}

	/** Connect now if offline (SSDP alive, IP change, discovery hit) */
	public kick(): void {
		if (!this.online && !this.connecting)
			this.schedule(0);
	}

	private schedule(ms: number): void {
		if (this.stopped)
			return;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.tryConnect(), ms);
	}

	private setConnection(state: IDeviceRuntime["connection"]): void {
		if (this.rt.connection === state)
			return;
		this.rt.connection = state;
		this.owner.notifyState(this);
	}

	private async tryConnect(): Promise<void> {
		if (this.stopped || this.online || this.connecting)
			return;
		const dev = this.dev;
		if (!dev?.ip) {
			this.schedule(this.owner.reconnectMs());
			return;
		}
		this.connecting = true;
		const first = !this.firstAttemptDone;
		const ip = dev.ip;
		const conn = new HeosConnection(ip);
		try {
			await conn.connect(3000);
			this.setConnection("connecting");
			const r = await conn.send("player/get_players", {}, 8000);
			const players = Array.isArray(r.payload) ? (r.payload as IHeosPlayer[]) : [];
			this.owner.upsertPlayers(players);
			const me = players.find((p) => this.owner.findDeviceIdForPlayer(p) === this.id);
			// Right after power-on the CLI answers before the player is registered
			if (!me)
				throw new Error("Speaker does not report itself as a player yet");
			if (me.ip && me.ip !== ip)
				throw new Error(`Speaker is now reachable at ${me.ip}`);
			if (this.stopped) {
				conn.close();
				return;
			}

			this.conn = conn;
			this.connecting = false;
			this.firstAttemptDone = true;
			conn.on("close", () => this.onClose(conn));
			conn.on("event", (n, p) => this.onEvent(n, p));
			this.rt.onlineSince = Date.now();
			this.rt.lastError = null;
			this.setConnection("online");
			conn.send("system/register_for_change_events", { enable: "on" }).catch(() => {});
			this.hbTimer = setInterval(() => this.heartbeat(), 15000);
			this.pollTimer = setInterval(() => void this.refresh(), 30000);
			this.owner.log(`${dev.name}: online (${ip})`);
			void this.refresh();
			if (!this.rt.inputs)
				void this.loadInputs().catch(() => {});
			this.owner.onLinkOnline(this, first ? "startup" : "poweron");
		} catch (e) {
			conn.close();
			this.connecting = false;
			this.firstAttemptDone = true;
			this.rt.lastError = (e as Error).message;
			this.setConnection("offline");
			this.schedule(this.owner.reconnectMs());
		}
	}

	private onClose(conn: HeosConnection): void {
		if (this.conn !== conn)
			return;
		clearInterval(this.hbTimer);
		clearInterval(this.pollTimer);
		this.conn = undefined;
		this.automationToken++;
		Object.assign(this.rt, { playState: "unknown", nowPlaying: null, volume: null, mute: null, onlineSince: null });
		this.setConnection("offline");
		this.owner.onLinkOffline(this);
		this.schedule(this.owner.reconnectMs());
	}

	private heartbeat(): void {
		const c = this.conn;
		if (c)
			c.send("system/heart_beat", {}, 6000).catch(() => c.close());
	}

	private onEvent(name: string, p: HeosParams): void {
		// Change events are broadcast for all players of the HEOS system
		if (p["pid"] !== undefined && p["pid"] !== String(this.dev?.pid))
			return;
		switch (name) {
			case "player_state_changed":
				this.rt.playState = PLAY_STATES.includes(p["state"] as PlayState) ? (p["state"] as PlayState) : "unknown";
				this.owner.notifyState(this);
				break;
			case "player_now_playing_changed":
				void this.loadNowPlaying().then(() => this.owner.notifyState(this));
				break;
			case "player_volume_changed":
				this.rt.volume = clampVolume(p["level"]);
				this.rt.mute = p["mute"] === "on";
				this.owner.notifyState(this);
				break;
			default:
				break;
		}
	}

	private async loadNowPlaying(): Promise<void> {
		try {
			const r = await this.cmd("player/get_now_playing_media", { pid: this.dev?.pid });
			const m = (r.payload ?? {}) as Record<string, unknown>;
			const s = (k: string): string | undefined => (typeof m[k] === "string" && m[k] ? (m[k] as string) : undefined);
			const np: INowPlaying = {
				type: s("type"),
				song: s("song"),
				artist: s("artist"),
				album: s("album"),
				station: s("station"),
				imageUrl: s("image_url"),
				mid: s("mid"),
			};
			this.rt.nowPlaying = Object.values(np).some((v) => v !== undefined) ? np : null;
		} catch {
			// keep previous
		}
	}

	/** Reads play state, now playing and volume from the device */
	public async refresh(): Promise<void> {
		if (!this.conn)
			return;
		const pid = this.dev?.pid;
		try {
			const st = (await this.cmd("player/get_play_state", { pid })).params["state"];
			this.rt.playState = PLAY_STATES.includes(st as PlayState) ? (st as PlayState) : "unknown";
		} catch {
			// ignore
		}
		await this.loadNowPlaying();
		try {
			this.rt.volume = clampVolume((await this.cmd("player/get_volume", { pid })).params["level"]);
			this.rt.mute = (await this.cmd("player/get_mute", { pid })).params["state"] === "on";
		} catch {
			// ignore
		}
		this.owner.notifyState(this);
	}

	private cmd(command: string, params: Record<string, string | number | undefined>, timeoutMs?: number) {
		if (!this.conn)
			return Promise.reject(new Error("Speaker is offline"));
		return this.conn.send(command, params, timeoutMs);
	}

	public async playInput(input: string): Promise<void> {
		await this.cmd("browse/play_input", { pid: this.dev?.pid, input }, 20000);
	}

	public async setVolume(level: number): Promise<void> {
		await this.cmd("player/set_volume", { pid: this.dev?.pid, level: clampVolume(level) ?? 0 });
	}

	public async setPlayState(state: "play" | "pause" | "stop"): Promise<void> {
		await this.cmd("player/set_play_state", { pid: this.dev?.pid, state });
	}

	/**
	 * Best effort: asks the HEOS system for the physical inputs of this device (source 1027 = AUX inputs).
	 * Not all firmware versions answer this; the UI then falls back to the generic catalog.
	 *
	 * @returns - inputs reported by the device (empty if not supported)
	 */
	public async loadInputs(): Promise<IInput[]> {
		const found: IInput[] = [];
		try {
			const r = await this.cmd("browse/browse", { sid: 1027 });
			const items = Array.isArray(r.payload) ? (r.payload as Array<{ name?: string; sid?: number; }>) : [];
			const mine = items.filter((it) => it.sid !== undefined && (it.name === this.dev?.name || items.length === 1));
			for (const it of mine) {
				const r2 = await this.cmd("browse/browse", { sid: it.sid });
				for (const x of (Array.isArray(r2.payload) ? r2.payload : []) as Array<{ mid?: string; name?: string; }>) {
					if (typeof x.mid === "string" && x.mid.startsWith("inputs/"))
						found.push({ mid: x.mid, name: x.name || x.mid });
				}
			}
		} catch {
			// not supported
		}
		this.rt.inputs = found.length ? found : null;
		this.owner.notifyState(this);
		return found;
	}
}
