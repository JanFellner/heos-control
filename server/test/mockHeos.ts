// Simulated HEOS system for tests: several speakers, each with its own CLI listener on <ip>:1255.
// Loopback addresses 127.0.0.x are used as speaker IPs (Linux routes the whole 127/8 range to lo).
// A powered-off speaker closes its listener and all connections, like a real speaker without power.
import net from "node:net";

export interface IMockSpeakerConfig {
	ip: string;
	pid: number;
	name: string;
	model?: string;
	serial?: string;
	/** Number of play_input calls after each power-on that fail (to test retries) */
	failInputsAfterPowerOn?: number;
}

/** One simulated speaker */
export class MockSpeaker {
	public powered = false;
	public input = "";
	public playState: "play" | "pause" | "stop" = "stop";
	public volume = 20;
	/** All play_input calls (input names) since creation */
	public readonly inputCalls: string[] = [];
	private server?: net.Server;
	private readonly sockets = new Set<net.Socket>();
	private failInputs = 0;

	public constructor(private readonly system: MockHeosSystem, public readonly cfg: IMockSpeakerConfig) {}

	public player(): Record<string, unknown> {
		return {
			name: this.cfg.name,
			pid: this.cfg.pid,
			model: this.cfg.model ?? "HEOS 1",
			version: "3.34.620",
			ip: this.cfg.ip,
			network: "wired",
			lineout: 0,
			serial: this.cfg.serial,
		};
	}

	public async powerOn(): Promise<void> {
		if (this.powered)
			return;
		this.failInputs = this.cfg.failInputsAfterPowerOn ?? 0;
		// A real speaker forgets the analog input across a power cycle
		this.input = "";
		this.playState = "stop";
		await new Promise<void>((resolve, reject) => {
			this.server = net.createServer((s) => this.onClient(s));
			this.server.once("error", reject);
			this.server.listen(1255, this.cfg.ip, () => resolve());
		});
		this.powered = true;
	}

	public async powerOff(): Promise<void> {
		if (!this.powered)
			return;
		this.powered = false;
		for (const s of this.sockets)
			s.destroy();
		this.sockets.clear();
		await new Promise<void>((r) => this.server?.close(() => r()));
	}

	private onClient(sock: net.Socket): void {
		this.sockets.add(sock);
		let buf = "";
		sock.on("close", () => this.sockets.delete(sock));
		sock.on("error", () => {});
		sock.on("data", (d) => {
			buf += d.toString();
			let i: number;
			while ((i = buf.indexOf("\r\n")) >= 0) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 2);
				this.handle(sock, line);
			}
		});
	}

	private reply(sock: net.Socket, command: string, result: "success" | "fail", message: string, payload?: unknown): void {
		const o: Record<string, unknown> = { heos: { command, result, message } };
		if (payload !== undefined)
			o["payload"] = payload;
		sock.write(JSON.stringify(o) + "\r\n");
	}

	private handle(sock: net.Socket, line: string): void {
		const url = new URL(line);
		const command = `${url.hostname}${url.pathname}`;
		const q = Object.fromEntries(url.searchParams.entries());
		const target = q["pid"] ? this.system.byPid(Number(q["pid"])) : this;
		const msg = new URLSearchParams(q).toString().replace(/%2F/g, "/");
		if (q["pid"] && !target?.powered) {
			this.reply(sock, command, "fail", `eid=2&text=ID Not Valid&${msg}`);
			return;
		}
		const t = target ?? this;
		switch (command) {
			case "system/heart_beat":
			case "system/register_for_change_events":
				this.reply(sock, command, "success", msg);
				break;
			case "player/get_players":
				this.reply(sock, command, "success", "", this.system.onlinePlayers());
				break;
			case "player/get_play_state":
				this.reply(sock, command, "success", `pid=${t.cfg.pid}&state=${t.playState}`);
				break;
			case "player/set_play_state":
				t.playState = q["state"] as MockSpeaker["playState"];
				this.reply(sock, command, "success", msg);
				this.system.event(`player_state_changed`, `pid=${t.cfg.pid}&state=${t.playState}`);
				break;
			case "player/get_volume":
				this.reply(sock, command, "success", `pid=${t.cfg.pid}&level=${t.volume}`);
				break;
			case "player/set_volume":
				t.volume = Number(q["level"]);
				this.reply(sock, command, "success", msg);
				this.system.event("player_volume_changed", `pid=${t.cfg.pid}&level=${t.volume}&mute=off`);
				break;
			case "player/get_mute":
				this.reply(sock, command, "success", `pid=${t.cfg.pid}&state=off`);
				break;
			case "player/get_now_playing_media":
				this.reply(sock, command, "success", msg, t.input ? { type: "station", station: t.input, mid: t.input } : {});
				break;
			case "browse/browse":
				// This firmware does not report inputs
				this.reply(sock, command, "fail", `eid=1&text=Unrecognized Command&${msg}`);
				break;
			case "browse/play_input": {
				t.inputCalls.push(q["input"] ?? "");
				// Real devices answer "command under process" first for slow commands
				this.reply(sock, command, "success", "command under process&" + msg);
				if (t.failInputs > 0) {
					t.failInputs--;
					setTimeout(() => this.reply(sock, command, "fail", `eid=13&text=Processing previous command&${msg}`), 50);
					break;
				}
				t.input = q["input"] ?? "";
				t.playState = "play";
				setTimeout(() => {
					this.reply(sock, command, "success", msg);
					this.system.event("player_now_playing_changed", `pid=${t.cfg.pid}`);
					this.system.event("player_state_changed", `pid=${t.cfg.pid}&state=play`);
				}, 50);
				break;
			}
			default:
				this.reply(sock, command, "fail", `eid=1&text=Unrecognized Command&${msg}`);
		}
	}

	/** Sends a change event to every client connected to this speaker */
	public sendEvent(name: string, message: string): void {
		for (const s of this.sockets)
			s.write(JSON.stringify({ heos: { command: `event/${name}`, message } }) + "\r\n");
	}
}

/** A HEOS system: speakers know each other (get_players returns all powered speakers) */
export class MockHeosSystem {
	public readonly speakers: MockSpeaker[];

	public constructor(configs: IMockSpeakerConfig[]) {
		this.speakers = configs.map((c) => new MockSpeaker(this, c));
	}

	public byPid(pid: number): MockSpeaker | undefined {
		return this.speakers.find((s) => s.cfg.pid === pid);
	}

	public onlinePlayers(): Array<Record<string, unknown>> {
		return this.speakers.filter((s) => s.powered).map((s) => s.player());
	}

	public event(name: string, message: string): void {
		for (const s of this.speakers)
			s.sendEvent(name, message);
	}

	public async stop(): Promise<void> {
		for (const s of this.speakers)
			await s.powerOff();
	}
}
