// ROSE client: one WebSocket to the server (/ws), the three generated interfaces and the event handlers.
import { HeosControl_DevicesROSE } from "../stub/HeosControl_DevicesROSE";
import { IHeosControl_DevicesROSE_Event_Handler } from "../stub/HeosControl_DevicesROSE_Interface";
import { HeosControl_ProfilesROSE } from "../stub/HeosControl_ProfilesROSE";
import { IHeosControl_ProfilesROSE_Event_Handler } from "../stub/HeosControl_ProfilesROSE_Interface";
import { HeosControl_SystemROSE } from "../stub/HeosControl_SystemROSE";
import { IHeosControl_SystemROSE_Event_Handler } from "../stub/HeosControl_SystemROSE_Interface";
import { TSASN1BrowserClient } from "../stub/TSASN1BrowserClient";
import { IClientConnectionCallback } from "../stub/TSASN1Client";
import { EASN1TransportEncoding } from "../stub/TSInvokeContext";
import { AsnInvokeProblem } from "../stub/TSROSEBase";
import { ENetUC_Common, HeosControl_Devices as D, HeosControl_Profiles as P, HeosControl_System as S } from "../stub/types";
import { update } from "./store";

const MAX_LOG = 300;

/** Event handlers of all three interfaces; they only update the store */
class EventSink implements IHeosControl_DevicesROSE_Event_Handler, IHeosControl_ProfilesROSE_Event_Handler, IHeosControl_SystemROSE_Event_Handler {
	public onEvent_asnHeosDeviceChanged(a: D.AsnHeosDeviceChangedArgument): void {
		update((s) => ({ devices: { ...s.devices, [a.device.u8sDeviceID]: a.device } }));
	}

	public onEvent_asnHeosDeviceRemoved(a: D.AsnHeosDeviceRemovedArgument): void {
		update((s) => {
			const devices = { ...s.devices };
			const states = { ...s.states };
			delete devices[a.u8sDeviceID];
			delete states[a.u8sDeviceID];
			return { devices, states };
		});
	}

	public onEvent_asnHeosDeviceStateChanged(a: D.AsnHeosDeviceStateChangedArgument): void {
		update((s) => ({ states: { ...s.states, [a.state.u8sDeviceID]: a.state } }));
	}

	public onEvent_asnHeosProfilesChanged(a: P.AsnHeosProfilesChangedArgument): void {
		update({ profiles: Array.from(a.profiles), activeProfileId: a.u8sActiveProfileID });
	}

	public onEvent_asnHeosSettingsChanged(a: S.AsnHeosSettingsChangedArgument): void {
		update({ settings: a.settings });
	}

	public onEvent_asnHeosLogEntryAdded(a: S.AsnHeosLogEntryAddedArgument): void {
		update((s) => ({ log: [...s.log, a.entry].slice(-MAX_LOG) }));
	}

	public onEvent_asnHeosScanStateChanged(a: S.AsnHeosScanStateChangedArgument): void {
		update({ scanState: a.scanState });
	}
}

/**
 * Unwraps an invoke response
 *
 * @param r - the response of an invoke_ call
 * @param cls - expected result class
 * @returns - the result
 * @throws Error with a readable message for AsnRequestError, AsnInvokeProblem or timeouts
 */
export function unwrap<T>(r: T | ENetUC_Common.AsnRequestError | AsnInvokeProblem | undefined, cls: new(...a: never[]) => T): T {
	if (r instanceof cls)
		return r;
	if (r instanceof ENetUC_Common.AsnRequestError)
		throw new Error(r.u8sErrorString);
	if (r instanceof AsnInvokeProblem)
		throw new Error(r.details || "Call rejected");
	throw new Error("No response from the server");
}

class HeosClient extends TSASN1BrowserClient implements IClientConnectionCallback {
	public readonly devices: HeosControl_DevicesROSE;
	public readonly profiles: HeosControl_ProfilesROSE;
	public readonly system: HeosControl_SystemROSE;

	public constructor() {
		super(EASN1TransportEncoding.BER);
		this.encodeContext.bAddTypes = false;
		this.defaultTimeout = 30000;
		const proto = window.location.protocol === "https:" ? "wss" : "ws";
		this.setTarget(`${proto}://${window.location.host}/ws`);
		const sink = new EventSink();
		this.devices = new HeosControl_DevicesROSE(this, true, sink);
		this.profiles = new HeosControl_ProfilesROSE(this, true, sink);
		this.system = new HeosControl_SystemROSE(this, true, sink);
		this.addConnectionCallback(this);
	}

	public async onClientConnected(_bReconnected: boolean): Promise<void> {
		update({ connected: true });
		// Load everything after every (re)connect; events only cover changes while connected
		void this.loadAll().catch(() => {});
	}

	public async onClientDisconnected(_bControlledDisconnect: boolean): Promise<void> {
		update({ connected: false });
	}

	/** Reads the complete state from the server */
	public async loadAll(): Promise<void> {
		const [dev, prof, sys] = await Promise.all([
			this.devices.invoke_asnHeosGetDevices(new D.AsnHeosGetDevicesArgument()),
			this.profiles.invoke_asnHeosGetProfiles(new P.AsnHeosGetProfilesArgument()),
			this.system.invoke_asnHeosGetSystemState(new S.AsnHeosGetSystemStateArgument()),
		]);
		const d = unwrap(dev, D.AsnHeosGetDevicesResult);
		const p = unwrap(prof, P.AsnHeosGetProfilesResult);
		const s = unwrap(sys, S.AsnHeosGetSystemStateResult);
		update({
			devices: Object.fromEntries(Array.from(d.devices, (x) => [x.u8sDeviceID, x])),
			states: Object.fromEntries(Array.from(d.states, (x) => [x.u8sDeviceID, x])),
			inputCatalog: Array.from(d.inputCatalog),
			profiles: Array.from(p.profiles),
			activeProfileId: p.u8sActiveProfileID,
			settings: s.settings,
			scanState: s.scanState,
			log: Array.from(s.log).slice(-MAX_LOG),
		});
	}
}

export const theClient = new HeosClient();
