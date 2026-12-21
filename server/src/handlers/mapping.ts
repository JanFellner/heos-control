// Maps the internal model (heos/model.ts) to the generated ASN.1 types and back.
import { DeviceLink } from "../heos/deviceLink.js";
import {
	AutomationMode,
	AutomationStatus,
	ConnectionState,
	HeosControlError,
	IAutomation,
	IDevice,
	IInput,
	ILogEntry,
	IProfile,
	IProfileEntry,
	IScanState,
	ISettings,
	LogLevel,
	PlayState,
	ProfileAction,
} from "../heos/model.js";
import { ENetUC_Common, HeosControl_Devices as D, HeosControl_Profiles as P, HeosControl_System as S } from "../stub/types.js";

// ---------- enums ----------

const automationModes: Record<AutomationMode, D.AsnHeosAutomationMode> = {
	none: D.AsnHeosAutomationMode.none,
	custom: D.AsnHeosAutomationMode.custom,
	activeProfile: D.AsnHeosAutomationMode.activeProfile,
};
const connectionStates: Record<ConnectionState, D.AsnHeosConnectionState> = {
	offline: D.AsnHeosConnectionState.offline,
	connecting: D.AsnHeosConnectionState.connecting,
	online: D.AsnHeosConnectionState.online,
};
const playStates: Record<PlayState, D.AsnHeosPlayState> = {
	unknown: D.AsnHeosPlayState.unknown,
	play: D.AsnHeosPlayState.play,
	pause: D.AsnHeosPlayState.pause,
	stop: D.AsnHeosPlayState.stop,
};
const automationStates: Record<AutomationStatus, D.AsnHeosAutomationStatus> = {
	idle: D.AsnHeosAutomationStatus.idle,
	waiting: D.AsnHeosAutomationStatus.waiting,
	ok: D.AsnHeosAutomationStatus.ok,
	failed: D.AsnHeosAutomationStatus.failed,
	aborted: D.AsnHeosAutomationStatus.aborted,
};
const profileActions: Record<ProfileAction, P.AsnHeosProfileAction> = {
	none: P.AsnHeosProfileAction.none,
	input: P.AsnHeosProfileAction.input,
	stop: P.AsnHeosProfileAction.stop,
};
const logLevels: Record<LogLevel, S.AsnHeosLogLevel> = {
	info: S.AsnHeosLogLevel.info,
	warn: S.AsnHeosLogLevel.warn,
	error: S.AsnHeosLogLevel.error,
};

/** Reverse lookup of one of the maps above */
function reverse<K extends string, V>(map: Record<K, V>, v: V, fallback: K): K {
	return (Object.keys(map) as K[]).find((k) => map[k] === v) ?? fallback;
}

const optVolume = (v: number | null): number | undefined => (v === null ? undefined : v);
const time = (ms: number | null): Date | undefined => (ms === null ? undefined : new Date(ms));

// ---------- devices ----------

export function toAsnInput(i: IInput): D.AsnHeosInput {
	return new D.AsnHeosInput({ u8sMid: i.mid, u8sName: i.name });
}

export function toAsnAutomation(a: IAutomation): D.AsnHeosAutomation {
	return new D.AsnHeosAutomation({
		iMode: automationModes[a.mode],
		u8sInput: a.input,
		iDelaySec: a.delaySec,
		iRetries: a.retries,
		iVolume: optVolume(a.volume),
	});
}

export function fromAsnAutomation(a: D.AsnHeosAutomation): IAutomation {
	return {
		mode: reverse(automationModes, a.iMode, "none"),
		input: a.u8sInput,
		delaySec: a.iDelaySec,
		retries: a.iRetries,
		volume: a.iVolume ?? null,
	};
}

export function toAsnDevice(d: IDevice): D.AsnHeosDevice {
	return new D.AsnHeosDevice({
		u8sDeviceID: d.id,
		iPid: d.pid,
		u8sName: d.name,
		u8sModel: d.model,
		u8sVersion: d.version,
		u8sIP: d.ip,
		stFirstSeen: new Date(d.firstSeen),
		stLastSeen: new Date(d.lastSeen),
		automation: toAsnAutomation(d.automation),
		u8sSerial: d.serial ?? undefined,
		u8sNetwork: d.network ?? undefined,
	});
}

export function toAsnDeviceState(link: DeviceLink): D.AsnHeosDeviceState {
	const rt = link.rt;
	const np = rt.nowPlaying;
	return new D.AsnHeosDeviceState({
		u8sDeviceID: link.id,
		iConnectionState: connectionStates[rt.connection],
		iPlayState: playStates[rt.playState],
		iAutomationStatus: automationStates[rt.automationStatus],
		nowPlaying: np
			? new D.AsnHeosNowPlaying({
				u8sType: np.type,
				u8sSong: np.song,
				u8sArtist: np.artist,
				u8sAlbum: np.album,
				u8sStation: np.station,
				u8sImageUrl: np.imageUrl,
				u8sMid: np.mid,
			})
			: undefined,
		iVolume: optVolume(rt.volume),
		bMute: rt.mute ?? undefined,
		inputs: rt.inputs ? rt.inputs.map(toAsnInput) : undefined,
		stAutomationTime: time(rt.automationTime),
		stOnlineSince: time(rt.onlineSince),
		u8sLastError: rt.lastError ?? undefined,
	});
}

export function fromAsnPlayState(s: D.AsnHeosPlayState): "play" | "pause" | "stop" {
	const v = reverse(playStates, s, "unknown");
	if (v === "unknown")
		throw new HeosControlError("Invalid play state", 12);
	return v;
}

// ---------- profiles ----------

export function toAsnProfile(p: IProfile): P.AsnHeosProfile {
	return new P.AsnHeosProfile({
		u8sProfileID: p.id,
		u8sName: p.name,
		entries: p.entries.map(
			(e) =>
				new P.AsnHeosProfileEntry({
					u8sDeviceID: e.deviceId,
					iAction: profileActions[e.action],
					u8sInput: e.input,
					iVolume: optVolume(e.volume),
				}),
		),
	});
}

export function fromAsnProfile(p: P.AsnHeosProfile): IProfile {
	return {
		id: p.u8sProfileID,
		name: p.u8sName,
		entries: p.entries.map((e): IProfileEntry => ({
			deviceId: e.u8sDeviceID,
			action: reverse(profileActions, e.iAction, "none"),
			input: e.u8sInput,
			volume: e.iVolume ?? null,
		})),
	};
}

// ---------- system ----------

export function toAsnSettings(s: ISettings): S.AsnHeosSettings {
	return new S.AsnHeosSettings({
		iScanIntervalSec: s.scanIntervalSec,
		iReconnectIntervalSec: s.reconnectIntervalSec,
		bTriggerOnStartup: s.triggerOnStartup,
		subnets: [...s.subnets],
		manualHosts: [...s.manualHosts],
	});
}

export function fromAsnSettings(s: S.AsnHeosSettings): ISettings {
	return {
		scanIntervalSec: s.iScanIntervalSec,
		reconnectIntervalSec: s.iReconnectIntervalSec,
		triggerOnStartup: s.bTriggerOnStartup,
		subnets: [...s.subnets],
		manualHosts: [...s.manualHosts],
	};
}

export function toAsnLogEntry(e: ILogEntry): S.AsnHeosLogEntry {
	return new S.AsnHeosLogEntry({ stTime: new Date(e.time), iLevel: logLevels[e.level], u8sMessage: e.message });
}

export function toAsnScanState(s: IScanState): S.AsnHeosScanState {
	return new S.AsnHeosScanState({
		bScanning: s.scanning,
		stLastScan: time(s.lastScan),
		iLastScanHosts: s.lastScanHosts ?? undefined,
	});
}

// ---------- errors ----------

/**
 * Runs a handler body and converts thrown errors into an AsnRequestError result
 *
 * @param fn - the handler body
 * @returns - the result of fn or an AsnRequestError
 */
export async function guard<T>(fn: () => Promise<T> | T): Promise<T | ENetUC_Common.AsnRequestError> {
	try {
		return await fn();
	} catch (e) {
		const code = e instanceof HeosControlError ? e.code : 1;
		return new ENetUC_Common.AsnRequestError({ iErrorDetail: code, u8sErrorString: (e as Error).message });
	}
}
