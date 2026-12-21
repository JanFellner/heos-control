// Minimal HEOS CLI client: TCP port 1255, one JSON object per line (CRLF terminated).
// Commands are serialized; the device answers in order. Events arrive interleaved as "event/..." lines.
import { EventEmitter } from "node:events";
import net from "node:net";

export const HEOS_PORT = Number(process.env["HEOS_CLI_PORT"] || 1255);

/** Key/value pairs of the HEOS "message" field (pid=1&state=play) */
export type HeosParams = Record<string, string>;

/** A successful command response */
export interface IHeosResponse {
	params: HeosParams;
	payload: unknown;
	message: string;
}

/** Error raised for result=fail responses; eid is the HEOS error id */
export class HeosError extends Error {
	public constructor(message: string, public readonly eid?: string) {
		super(message);
	}
}

interface IPending {
	command: string;
	line: string;
	timeoutMs: number;
	timer?: NodeJS.Timeout;
	resolve: (r: IHeosResponse) => void;
	reject: (e: Error) => void;
}

interface IHeosRaw {
	heos?: { command?: string; result?: string; message?: string };
	payload?: unknown;
}

// HEOS reserves & = % inside values
const enc = (v: string | number): string => String(v).replace(/%/g, "%25").replace(/&/g, "%26").replace(/=/g, "%3D");

/**
 * Parses the HEOS message field into key/value pairs
 *
 * @param msg - the raw message, e.g. "pid=12&state=play"
 * @returns - the parsed pairs
 */
export function parseMessage(msg: string | undefined): HeosParams {
	const out: HeosParams = {};
	if (!msg)
		return out;
	for (const part of msg.split("&")) {
		const i = part.indexOf("=");
		if (i < 0) {
			out[part] = "";
			continue;
		}
		let v = part.slice(i + 1);
		try {
			v = decodeURIComponent(v);
		} catch {
			// keep raw value
		}
		out[part.slice(0, i)] = v;
	}
	return out;
}

/**
 * One CLI connection to one HEOS device.
 * Emits "event" (name, params) for change events and "close" when an open connection drops.
 */
export class HeosConnection extends EventEmitter<{ event: [string, HeosParams]; close: []; }> {
	private sock?: net.Socket;
	private buf = "";
	private queue: IPending[] = [];
	private current?: IPending;
	private open = false;

	public constructor(public readonly host: string) {
		super();
	}

	/** True while the TCP connection is established */
	public get isOpen(): boolean {
		return this.open;
	}

	/**
	 * Opens the TCP connection
	 *
	 * @param timeoutMs - connect timeout
	 */
	public connect(timeoutMs = 3000): Promise<void> {
		return new Promise((resolve, reject) => {
			let settled = false;
			const sock = net.createConnection({ host: this.host, port: HEOS_PORT });
			sock.setNoDelay(true);
			const timer = setTimeout(() => {
				if (settled)
					return;
				settled = true;
				sock.destroy();
				reject(new Error("Connect timeout"));
			}, timeoutMs);
			sock.on("connect", () => {
				if (settled)
					return;
				settled = true;
				clearTimeout(timer);
				this.sock = sock;
				this.open = true;
				sock.setKeepAlive(true, 10000);
				resolve();
			});
			sock.on("error", (err) => {
				if (settled)
					return;
				settled = true;
				clearTimeout(timer);
				reject(err);
			});
			sock.on("data", (d) => this.onData(d));
			sock.on("close", () => {
				clearTimeout(timer);
				const was = this.open;
				this.open = false;
				this.failAll(new Error("Connection closed"));
				if (was)
					this.emit("close");
			});
		});
	}

	/** Closes the connection (emits close if it was open) */
	public close(): void {
		this.sock?.destroy();
	}

	/**
	 * Sends a CLI command and waits for its response
	 *
	 * @param command - e.g. player/get_players
	 * @param params - query parameters, undefined values are skipped
	 * @param timeoutMs - response timeout (HEOS may answer "command under process" first)
	 * @returns - the response
	 */
	public send(command: string, params: Record<string, string | number | undefined> = {}, timeoutMs = 15000): Promise<IHeosResponse> {
		return new Promise((resolve, reject) => {
			if (!this.open) {
				reject(new Error("Not connected"));
				return;
			}
			const qs = Object.entries(params)
				.filter((e): e is [string, string | number] => e[1] !== undefined)
				.map(([k, v]) => `${k}=${enc(v)}`)
				.join("&");
			this.queue.push({ command, line: `heos://${command}${qs ? "?" + qs : ""}\r\n`, timeoutMs, resolve, reject });
			this.next();
		});
	}

	private next(): void {
		if (this.current || !this.queue.length || !this.open || !this.sock)
			return;
		const c = this.queue.shift()!;
		this.current = c;
		c.timer = setTimeout(() => {
			if (this.current !== c)
				return;
			this.current = undefined;
			c.reject(new Error(`Timeout: ${c.command}`));
			this.next();
		}, c.timeoutMs);
		this.sock.write(c.line);
	}

	private failAll(err: Error): void {
		if (this.current) {
			clearTimeout(this.current.timer);
			this.current.reject(err);
			this.current = undefined;
		}
		for (const c of this.queue)
			c.reject(err);
		this.queue = [];
	}

	private onData(d: Buffer | string): void {
		this.buf += typeof d === "string" ? d : d.toString("utf8");
		let i: number;
		while ((i = this.buf.indexOf("\n")) >= 0) {
			const line = this.buf.slice(0, i).trim();
			this.buf = this.buf.slice(i + 1);
			if (line)
				this.onLine(line);
		}
		if (this.buf.length > 1_000_000)
			this.buf = "";
	}

	private onLine(line: string): void {
		let msg: IHeosRaw;
		try {
			msg = JSON.parse(line) as IHeosRaw;
		} catch {
			return;
		}
		const h = msg.heos ?? {};
		const cmd = h.command ?? "";
		if (cmd.startsWith("event/")) {
			this.emit("event", cmd.slice(6), parseMessage(h.message));
			return;
		}
		const c = this.current;
		if (!c || c.command !== cmd)
			return;
		// Long running commands first answer with "command under process", the real answer follows
		if (h.message?.includes("command under process"))
			return;
		clearTimeout(c.timer);
		this.current = undefined;
		const params = parseMessage(h.message);
		if (h.result === "fail")
			c.reject(new HeosError(params["text"] || h.message || "HEOS error", params["eid"]));
		else
			c.resolve({ params, payload: msg.payload, message: h.message ?? "" });
		this.next();
	}
}
