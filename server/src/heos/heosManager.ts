import crypto from "node:crypto";
import { EventEmitter } from "node:events";

import { DeviceLink, IDeviceLinkOwner } from "./deviceLink.js";
import { cidrHosts, scanSubnets, ssdpListen, ssdpSearch } from "./discovery.js";
import { HeosConnection } from "./heosConnection.js";
import {
	ERR_DEVICE_OFFLINE,
	ERR_HEOS,
	ERR_INVALID_ARGUMENT,
	ERR_NOT_FOUND,
	ERR_UNKNOWN_DEVICE,
	HeosControlError,
	IAutomation,
	IDevice,
	IDeviceAction,
	IHeosPlayer,
	ILogEntry,
	IProfile,
	IProfileEntry,
	IScanState,
	ISettings,
	LogLevel,
	clampVolume,
	defaultAutomation,
} from "./model.js";
import { StateStore } from "./stateStore.js";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Events of the HeosManager; the ROSE handlers forward them to connected clients */
export interface IHeosManagerEvents {
	deviceChanged: [IDevice];
	deviceRemoved: [string];
	stateChanged: [DeviceLink];
	profilesChanged: [];
	settingsChanged: [ISettings];
	log: [ILogEntry];
	scanState: [IScanState];
}

/** Applied to every new log line (writes it to the server log as well) */
export type LogSink = (entry: ILogEntry) => void;

/**
 * Business logic: device store, discovery, links, automations and profiles.
 * Has no knowledge of ROSE / ASN.1; the handlers map its model to the interface.
 */
export class HeosManager extends EventEmitter<IHeosManagerEvents> implements IDeviceLinkOwner {
	private readonly store: StateStore;
	private readonly links = new Map<string, DeviceLink>();
	private readonly logs: ILogEntry[] = [];
	private readonly stateTimers = new Map<string, NodeJS.Timeout>();
	private scanTimer?: NodeJS.Timeout;
	private ssdp?: ReturnType<typeof ssdpListen>;
	public readonly scanState: IScanState = { scanning: false, lastScan: null, lastScanHosts: null };

	public constructor(dataDirectory: string, private readonly sink?: LogSink) {
		super();
		this.store = new StateStore(dataDirectory, (m) => this.log(m, "error"));
	}

	private get state() {
		return this.store.state;
	}

	public start(options: { ssdp?: boolean; } = {}): void {
		for (const id of Object.keys(this.state.devices))
			this.ensureLink(id);
		if (options.ssdp !== false)
			this.ssdp = ssdpListen((ip) => this.onSsdpHost(ip), (m) => this.log(m, "warn"));
		this.log(`Started – ${Object.keys(this.state.devices).length} stored speaker(s)`);
		void this.scan();
		this.scheduleScan();
	}

	public stop(): void {
		clearInterval(this.scanTimer);
		this.ssdp?.close();
		for (const l of this.links.values())
			l.stop();
		this.store.flush();
	}

	// ---------- logging ----------

	public log(message: string, level: LogLevel = "info"): void {
		const entry: ILogEntry = { time: Date.now(), level, message };
		this.logs.push(entry);
		if (this.logs.length > 300)
			this.logs.shift();
		this.sink?.(entry);
		this.emit("log", entry);
	}

	public getLog(): ILogEntry[] {
		return [...this.logs];
	}

	// ---------- devices ----------

	public reconnectMs(): number {
		return Math.max(2, this.state.settings.reconnectIntervalSec) * 1000;
	}

	public getDevice(id: string): IDevice | undefined {
		return this.state.devices[id];
	}

	public getDevices(): IDevice[] {
		return Object.values(this.state.devices).sort((a, b) => a.name.localeCompare(b.name));
	}

	public getLinks(): DeviceLink[] {
		return this.getDevices().map((d) => this.ensureLink(d.id));
	}

	/**
	 * Returns the link of a device or throws
	 *
	 * @param id - device id
	 * @param mustBeOnline - throw if the device is offline
	 * @returns - the link
	 */
	public link(id: string, mustBeOnline = false): DeviceLink {
		const l = this.links.get(id);
		if (!l || !this.state.devices[id])
			throw new HeosControlError("Unknown speaker", ERR_UNKNOWN_DEVICE);
		if (mustBeOnline && !l.online)
			throw new HeosControlError(`${l.dev?.name ?? id} is offline`, ERR_DEVICE_OFFLINE);
		return l;
	}

	private idFor(p: IHeosPlayer): string {
		return p.serial ? `s:${p.serial}` : `p:${p.pid}`;
	}

	public findDeviceIdForPlayer(p: IHeosPlayer): string | undefined {
		const id = this.idFor(p);
		if (this.state.devices[id])
			return id;
		return Object.values(this.state.devices).find((d) => d.pid === p.pid)?.id;
	}

	private ensureLink(id: string): DeviceLink {
		let l = this.links.get(id);
		if (!l) {
			l = new DeviceLink(this, id);
			this.links.set(id, l);
			l.start();
		}
		return l;
	}

	/**
	 * Merges the player list of a HEOS system into the store.
	 * New players become devices (with automation "none"); known ones get their name/IP updated.
	 *
	 * @param players - payload of player/get_players
	 */
	public upsertPlayers(players: IHeosPlayer[]): void {
		const now = Date.now();
		for (const p of players) {
			if (typeof p?.pid !== "number")
				continue;
			let id = this.findDeviceIdForPlayer(p);
			let dev = id ? this.state.devices[id] : undefined;
			if (!dev) {
				id = this.idFor(p);
				dev = {
					id,
					pid: p.pid,
					name: p.name,
					model: p.model ?? "",
					version: p.version ?? "",
					serial: p.serial ?? null,
					ip: p.ip ?? "",
					network: p.network ?? null,
					firstSeen: now,
					lastSeen: now,
					automation: defaultAutomation(),
				};
				this.state.devices[id] = dev;
				this.log(`New speaker found: ${p.name} (${p.model ?? "?"}, ${p.ip ?? "?"})`);
				this.store.save();
				this.emit("deviceChanged", dev);
				this.ensureLink(id);
				continue;
			}
			const oldIp = dev.ip;
			let changed = false;
			const set = <K extends keyof IDevice>(k: K, v: IDevice[K] | undefined): void => {
				if (v !== undefined && v !== dev![k]) {
					dev![k] = v;
					changed = true;
				}
			};
			set("pid", p.pid);
			set("name", p.name);
			set("model", p.model);
			set("version", p.version);
			set("ip", p.ip);
			set("network", p.network);
			if (p.serial)
				set("serial", p.serial);
			if (changed) {
				this.store.save();
				this.emit("deviceChanged", dev);
			}
			if (oldIp !== dev.ip) {
				this.log(`${dev.name}: new IP ${dev.ip} (was ${oldIp})`);
				this.links.get(dev.id)?.kick();
			}
		}
	}

	public removeDevice(id: string): void {
		const dev = this.state.devices[id];
		if (!dev)
			throw new HeosControlError("Unknown speaker", ERR_UNKNOWN_DEVICE);
		this.links.get(id)?.stop();
		this.links.delete(id);
		delete this.state.devices[id];
		let profilesChanged = false;
		for (const p of Object.values(this.state.profiles)) {
			const before = p.entries.length;
			p.entries = p.entries.filter((e) => e.deviceId !== id);
			profilesChanged ||= before !== p.entries.length;
		}
		this.store.save();
		this.log(`${dev.name}: removed`);
		this.emit("deviceRemoved", id);
		if (profilesChanged)
			this.emit("profilesChanged");
	}

	public setAutomation(id: string, a: IAutomation): IAutomation {
		const dev = this.state.devices[id];
		if (!dev)
			throw new HeosControlError("Unknown speaker", ERR_UNKNOWN_DEVICE);
		dev.automation = {
			mode: ["none", "custom", "activeProfile"].includes(a.mode) ? a.mode : "none",
			input: String(a.input ?? "").trim(),
			volume: clampVolume(a.volume),
			delaySec: Math.max(0, Math.min(300, Math.round(Number(a.delaySec) || 0))),
			retries: Math.max(1, Math.min(30, Math.round(Number(a.retries) || 1))),
		};
		this.store.save();
		this.emit("deviceChanged", dev);
		return dev.automation;
	}

	/** Debounced state notification (many HEOS events arrive in bursts) */
	public notifyState(link: DeviceLink): void {
		if (this.stateTimers.has(link.id))
			return;
		this.stateTimers.set(
			link.id,
			setTimeout(() => {
				this.stateTimers.delete(link.id);
				if (this.links.get(link.id) === link)
					this.emit("stateChanged", link);
			}, 100),
		);
	}

	public async selectInput(id: string, input: string): Promise<void> {
		const l = this.link(id, true);
		if (!input.startsWith("inputs/"))
			throw new HeosControlError(`Invalid input: ${input}`, ERR_INVALID_ARGUMENT);
		await this.heos(() => l.playInput(input));
		this.log(`${l.dev?.name}: input ${input} selected`);
		setTimeout(() => void l.refresh(), 1500);
	}

	public async setPlayState(id: string, state: "play" | "pause" | "stop"): Promise<void> {
		const l = this.link(id, true);
		await this.heos(() => l.setPlayState(state));
	}

	public async setVolume(id: string, volume: number): Promise<void> {
		const l = this.link(id, true);
		const v = clampVolume(volume);
		if (v === null)
			throw new HeosControlError("Invalid volume", ERR_INVALID_ARGUMENT);
		await this.heos(() => l.setVolume(v));
	}

	public async refreshInputs(id: string) {
		const l = this.link(id, true);
		return l.loadInputs();
	}

	/** Maps HEOS failures to HeosControlError */
	private async heos<T>(fn: () => Promise<T>): Promise<T> {
		try {
			return await fn();
		} catch (e) {
			if (e instanceof HeosControlError)
				throw e;
			throw new HeosControlError((e as Error).message, ERR_HEOS);
		}
	}

	// ---------- discovery ----------

	public onLinkOnline(link: DeviceLink, reason: "startup" | "poweron"): void {
		const dev = link.dev;
		if (!dev)
			return;
		dev.lastSeen = Date.now();
		this.store.save();
		if (reason === "startup" && !this.state.settings.triggerOnStartup) {
			if (this.resolveAction(dev))
				this.log(`${dev.name}: already on at startup – automation skipped`);
			return;
		}
		void this.runAutomation(link.id, "power-on").catch((e: Error) => this.log(`${dev.name}: ${e.message}`, "error"));
	}

	public onLinkOffline(link: DeviceLink): void {
		const dev = link.dev;
		if (!dev)
			return;
		dev.lastSeen = Date.now();
		this.store.save();
		this.log(`${dev.name}: offline`);
	}

	private onSsdpHost(ip: string): void {
		const dev = Object.values(this.state.devices).find((d) => d.ip === ip);
		if (dev)
			this.links.get(dev.id)?.kick();
		else
			void this.probeHost(ip);
	}

	/**
	 * Connects to a host, reads its player list and merges it
	 *
	 * @param ip - IPv4 address
	 * @returns - true if a HEOS CLI answered
	 */
	public async probeHost(ip: string): Promise<boolean> {
		const known = Object.values(this.state.devices).find((d) => d.ip === ip);
		if (known && this.links.get(known.id)?.online)
			return true;
		const conn = new HeosConnection(ip);
		try {
			await conn.connect(2500);
			const r = await conn.send("player/get_players", {}, 8000);
			this.upsertPlayers(Array.isArray(r.payload) ? (r.payload as IHeosPlayer[]) : []);
			return true;
		} catch {
			if (known)
				this.links.get(known.id)?.kick();
			return false;
		} finally {
			conn.close();
		}
	}

	private setScanState(s: Partial<IScanState>): void {
		Object.assign(this.scanState, s);
		this.emit("scanState", { ...this.scanState });
	}

	/** One discovery run: SSDP, manual hosts and configured subnets */
	public async scan(): Promise<void> {
		if (this.scanState.scanning)
			return;
		this.setScanState({ scanning: true });
		let count = 0;
		try {
			const s = this.state.settings;
			const hosts = new Set([...(await ssdpSearch()), ...s.manualHosts]);
			if (s.subnets.length) {
				try {
					for (const h of await scanSubnets(s.subnets))
						hosts.add(h);
				} catch (e) {
					this.log((e as Error).message, "warn");
				}
			}
			for (const ip of hosts) {
				const dev = Object.values(this.state.devices).find((d) => d.ip === ip);
				if (dev && this.links.get(dev.id)?.online) {
					count++;
					continue;
				}
				if (await this.probeHost(ip))
					count++;
			}
		} finally {
			this.setScanState({ scanning: false, lastScan: Date.now(), lastScanHosts: count });
		}
	}

	private scheduleScan(): void {
		clearInterval(this.scanTimer);
		this.scanTimer = setInterval(() => void this.scan(), Math.max(30, this.state.settings.scanIntervalSec) * 1000);
	}

	public async addHost(ipRaw: string): Promise<void> {
		const ip = String(ipRaw ?? "").trim();
		try {
			if (cidrHosts(ip).length !== 1 || ip.includes("/"))
				throw new Error();
		} catch {
			throw new HeosControlError(`Invalid IP address: ${ip}`, ERR_INVALID_ARGUMENT);
		}
		if (!(await this.probeHost(ip)))
			throw new HeosControlError(`No HEOS speaker answers at ${ip} (port 1255)`, ERR_NOT_FOUND);
		if (!this.state.settings.manualHosts.includes(ip)) {
			this.state.settings.manualHosts.push(ip);
			this.store.save();
			this.emit("settingsChanged", this.state.settings);
		}
	}

	// ---------- settings ----------

	public getSettings(): ISettings {
		return this.state.settings;
	}

	public setSettings(s: ISettings): ISettings {
		const clean = (list: string[]): string[] => [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
		const subnets = clean(s.subnets);
		const manualHosts = clean(s.manualHosts);
		try {
			subnets.forEach((c) => cidrHosts(c));
			manualHosts.forEach((c) => {
				if (c.includes("/"))
					throw new Error(`Enter fixed IPs without a netmask: ${c}`);
				cidrHosts(c);
			});
		} catch (e) {
			throw new HeosControlError((e as Error).message, ERR_INVALID_ARGUMENT);
		}
		this.state.settings = {
			scanIntervalSec: Math.max(30, Math.round(Number(s.scanIntervalSec) || 300)),
			reconnectIntervalSec: Math.max(2, Math.round(Number(s.reconnectIntervalSec) || 10)),
			triggerOnStartup: Boolean(s.triggerOnStartup),
			subnets,
			manualHosts,
		};
		this.store.save();
		this.scheduleScan();
		this.emit("settingsChanged", this.state.settings);
		return this.state.settings;
	}

	// ---------- automations ----------

	/**
	 * Determines what the automation of a device does right now
	 *
	 * @param dev - the device
	 * @returns - the action, or undefined if nothing should happen
	 */
	public resolveAction(dev: IDevice): IDeviceAction | undefined {
		const a = dev.automation;
		if (a.mode === "custom") {
			if (!a.input && a.volume === null)
				return undefined;
			return { action: a.input ? "input" : "none", input: a.input, volume: a.volume };
		}
		if (a.mode === "activeProfile") {
			const p = this.state.activeProfileId ? this.state.profiles[this.state.activeProfileId] : undefined;
			return p?.entries.find((e) => e.deviceId === dev.id);
		}
		return undefined;
	}

	public describe(act: IDeviceAction): string {
		const parts: string[] = [];
		if (act.action === "input")
			parts.push(`input ${act.input}`);
		if (act.action === "stop")
			parts.push("stop");
		if (act.volume !== null)
			parts.push(`volume ${act.volume}`);
		return parts.join(", ") || "no change";
	}

	private async applyAction(link: DeviceLink, act: IDeviceAction): Promise<void> {
		if (act.action === "input" && act.input)
			await link.playInput(act.input);
		if (act.action === "stop")
			await link.setPlayState("stop");
		if (act.volume !== null)
			await link.setVolume(act.volume);
		setTimeout(() => void link.refresh(), 1500);
	}

	private setAutomationStatus(link: DeviceLink, status: DeviceLink["rt"]["automationStatus"]): void {
		link.rt.automationStatus = status;
		link.rt.automationTime = Date.now();
		this.notifyState(link);
	}

	/**
	 * Runs the automation of a device. Waits the configured delay (not for manual runs) and retries.
	 * A new run or the device going offline aborts a running one.
	 *
	 * @param id - device id
	 * @param reason - "manual" or "power-on"
	 */
	public async runAutomation(id: string, reason: "manual" | "power-on"): Promise<void> {
		const link = this.link(id, reason === "manual");
		const dev = link.dev!;
		const act = this.resolveAction(dev);
		if (!act) {
			if (reason === "manual")
				throw new HeosControlError("No automation, or no entry in the active profile", ERR_NOT_FOUND);
			return;
		}
		const a = dev.automation;
		const token = ++link.automationToken;
		const delay = reason === "manual" ? 0 : a.delaySec;
		this.setAutomationStatus(link, "waiting");
		this.log(`${dev.name}: automation (${reason}) → ${this.describe(act)}${delay ? ` in ${delay}s` : ""}`);
		if (delay)
			await sleep(delay * 1000);
		for (let i = 1; i <= a.retries; i++) {
			if (token !== link.automationToken || !link.online) {
				this.setAutomationStatus(link, "aborted");
				return;
			}
			try {
				await this.applyAction(link, act);
				this.setAutomationStatus(link, "ok");
				this.log(`${dev.name}: automation done (${this.describe(act)})`);
				return;
			} catch (e) {
				this.log(`${dev.name}: attempt ${i}/${a.retries} failed: ${(e as Error).message}`, "warn");
				if (i < a.retries)
					await sleep(5000);
			}
		}
		this.setAutomationStatus(link, "failed");
		this.log(`${dev.name}: automation failed`, "error");
		if (reason === "manual")
			throw new HeosControlError("Automation failed", ERR_HEOS);
	}

	// ---------- profiles ----------

	public getProfiles(): IProfile[] {
		return Object.values(this.state.profiles).sort((a, b) => a.name.localeCompare(b.name));
	}

	public getActiveProfileId(): string | null {
		return this.state.activeProfileId;
	}

	public saveProfile(p: IProfile): IProfile {
		const name = String(p.name ?? "").trim();
		if (!name)
			throw new HeosControlError("Profile name missing", ERR_INVALID_ARGUMENT);
		if (p.id && !this.state.profiles[p.id])
			throw new HeosControlError("Unknown profile", ERR_NOT_FOUND);
		const entries: IProfileEntry[] = (p.entries ?? [])
			.filter((e) => this.state.devices[e.deviceId])
			.map((e) => ({
				deviceId: e.deviceId,
				action: (["input", "stop", "none"] as const).includes(e.action) ? e.action : "none",
				input: String(e.input ?? "").trim(),
				volume: clampVolume(e.volume),
			}))
			.filter((e) => e.action !== "none" || e.volume !== null);
		for (const e of entries) {
			if (e.action === "input" && !e.input.startsWith("inputs/"))
				throw new HeosControlError(`Invalid input: ${e.input || "(empty)"}`, ERR_INVALID_ARGUMENT);
		}
		const id = p.id || crypto.randomUUID();
		const profile = { id, name, entries };
		this.state.profiles[id] = profile;
		this.store.save();
		this.emit("profilesChanged");
		return profile;
	}

	public deleteProfile(id: string): void {
		if (!this.state.profiles[id])
			throw new HeosControlError("Unknown profile", ERR_NOT_FOUND);
		delete this.state.profiles[id];
		if (this.state.activeProfileId === id)
			this.state.activeProfileId = null;
		this.store.save();
		this.emit("profilesChanged");
	}

	/**
	 * Activates a profile (or none) and applies it to the online devices of the profile
	 *
	 * @param id - profile id, undefined = no profile active
	 * @returns - one result per profile entry
	 */
	public async activateProfile(id: string | undefined): Promise<Array<{ deviceId: string; ok: boolean; error?: string; }>> {
		if (!id) {
			this.state.activeProfileId = null;
			this.store.save();
			this.log("No profile active");
			this.emit("profilesChanged");
			return [];
		}
		const p = this.state.profiles[id];
		if (!p)
			throw new HeosControlError("Unknown profile", ERR_NOT_FOUND);
		this.state.activeProfileId = id;
		this.store.save();
		this.log(`Profile "${p.name}" activated`);
		this.emit("profilesChanged");
		return Promise.all(
			p.entries.map(async (e) => {
				const l = this.links.get(e.deviceId);
				if (!l?.online)
					return { deviceId: e.deviceId, ok: false, error: "offline" };
				try {
					await this.applyAction(l, e);
					return { deviceId: e.deviceId, ok: true };
				} catch (err) {
					this.log(`${l.dev?.name}: applying profile failed: ${(err as Error).message}`, "warn");
					return { deviceId: e.deviceId, ok: false, error: (err as Error).message };
				}
			}),
		);
	}
}
