// Internal model of the HEOS control service. Independent of the ASN.1 types;
// the ROSE handlers map between both (see handlers/mapping.ts).

export type AutomationMode = "none" | "custom" | "activeProfile";

/** Power-on automation of a device */
export interface IAutomation {
	mode: AutomationMode;
	input: string;
	volume: number | null;
	delaySec: number;
	retries: number;
}

/** Persisted device configuration */
export interface IDevice {
	id: string;
	pid: number;
	name: string;
	model: string;
	version: string;
	serial: string | null;
	ip: string;
	network: string | null;
	firstSeen: number;
	lastSeen: number;
	automation: IAutomation;
}

export type ProfileAction = "none" | "input" | "stop";

/** Setting of one device inside a profile */
export interface IProfileEntry {
	deviceId: string;
	action: ProfileAction;
	input: string;
	volume: number | null;
}

/** A named profile */
export interface IProfile {
	id: string;
	name: string;
	entries: IProfileEntry[];
}

/** Server settings */
export interface ISettings {
	scanIntervalSec: number;
	reconnectIntervalSec: number;
	triggerOnStartup: boolean;
	subnets: string[];
	manualHosts: string[];
}

/** Everything that is written to state.json */
export interface IPersistedState {
	settings: ISettings;
	devices: Record<string, IDevice>;
	profiles: Record<string, IProfile>;
	activeProfileId: string | null;
}

export interface IInput {
	mid: string;
	name: string;
}

export interface INowPlaying {
	type?: string;
	song?: string;
	artist?: string;
	album?: string;
	station?: string;
	imageUrl?: string;
	mid?: string;
}

export type ConnectionState = "offline" | "connecting" | "online";
export type PlayState = "unknown" | "play" | "pause" | "stop";
export type AutomationStatus = "idle" | "waiting" | "ok" | "failed" | "aborted";

/** Runtime state of a device (not persisted) */
export interface IDeviceRuntime {
	connection: ConnectionState;
	playState: PlayState;
	nowPlaying: INowPlaying | null;
	volume: number | null;
	mute: boolean | null;
	inputs: IInput[] | null;
	automationStatus: AutomationStatus;
	automationTime: number | null;
	onlineSince: number | null;
	lastError: string | null;
}

export type LogLevel = "info" | "warn" | "error";

export interface ILogEntry {
	time: number;
	level: LogLevel;
	message: string;
}

export interface IScanState {
	scanning: boolean;
	lastScan: number | null;
	lastScanHosts: number | null;
}

/** An action that is applied to a device (from an automation or a profile entry) */
export interface IDeviceAction {
	action: ProfileAction;
	input: string;
	volume: number | null;
}

/** Player entry as returned by player/get_players */
export interface IHeosPlayer {
	pid: number;
	name: string;
	model?: string;
	version?: string;
	ip?: string;
	network?: string;
	serial?: string;
}

/** Generic HEOS input names, used when a device does not report its inputs */
export const INPUT_CATALOG: IInput[] = [
	{ mid: "inputs/aux_in_1", name: "AUX In 1 (analog)" },
	{ mid: "inputs/aux_in_2", name: "AUX In 2 (analog)" },
	{ mid: "inputs/aux_single", name: "AUX (single)" },
	{ mid: "inputs/line_in_1", name: "Line In 1" },
	{ mid: "inputs/line_in_2", name: "Line In 2" },
	{ mid: "inputs/analog_in_1", name: "Analog In 1" },
	{ mid: "inputs/phono", name: "Phono" },
	{ mid: "inputs/optical_in_1", name: "Optical In 1" },
	{ mid: "inputs/coax_in_1", name: "Coax In 1" },
	{ mid: "inputs/hdmi_arc_1", name: "HDMI ARC" },
	{ mid: "inputs/usbdac", name: "USB DAC" },
];

export const DEFAULT_SETTINGS: ISettings = {
	scanIntervalSec: 300,
	reconnectIntervalSec: 10,
	triggerOnStartup: false,
	subnets: [],
	manualHosts: [],
};

export const defaultAutomation = (): IAutomation => ({ mode: "none", input: "inputs/aux_in_1", volume: null, delaySec: 5, retries: 6 });

export const emptyRuntime = (): IDeviceRuntime => ({
	connection: "offline",
	playState: "unknown",
	nowPlaying: null,
	volume: null,
	mute: null,
	inputs: null,
	automationStatus: "idle",
	automationTime: null,
	onlineSince: null,
	lastError: null,
});

/**
 * Clamps a volume to 0..100, null/undefined/NaN become null
 *
 * @param v - raw value
 * @returns - the clamped volume or null
 */
export function clampVolume(v: unknown): number | null {
	if (v === null || v === undefined || v === "")
		return null;
	const n = Math.round(Number(v));
	if (!Number.isFinite(n))
		return null;
	return Math.max(0, Math.min(100, n));
}

/** Error with a numeric detail code, mapped to AsnRequestError by the handlers */
export class HeosControlError extends Error {
	public constructor(message: string, public readonly code = 1) {
		super(message);
	}
}

export const ERR_UNKNOWN_DEVICE = 10;
export const ERR_DEVICE_OFFLINE = 11;
export const ERR_INVALID_ARGUMENT = 12;
export const ERR_NOT_FOUND = 13;
export const ERR_HEOS = 20;
