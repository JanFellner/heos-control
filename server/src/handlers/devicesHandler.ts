import { theClientConnectionManager, theHeosManager } from "../globals.js";
import { INPUT_CATALOG } from "../heos/model.js";
import { ILogData } from "../lib/pinoLogger.js";
import { HeosControl_DevicesROSE } from "../stub/HeosControl_DevicesROSE.js";
import { IHeosControl_DevicesROSE_Invoke_Handler } from "../stub/HeosControl_DevicesROSE_Interface.js";
import { IASN1Transport, IReceiveInvokeContext } from "../stub/TSROSEBase.js";
import { ENetUC_Common, HeosControl_Devices as D } from "../stub/types.js";
import {
	fromAsnAutomation,
	fromAsnPlayState,
	guard,
	toAsnAutomation,
	toAsnDevice,
	toAsnDeviceState,
	toAsnInput,
} from "./mapping.js";

type Result<T> = Promise<T | ENetUC_Common.AsnRequestError | undefined>;

/**
 * ROSE implementation of HEOS-Control-Devices.
 * Invokes are forwarded to the HeosManager; manager events are broadcast to all WebSocket clients.
 */
export class DevicesHandler implements IHeosControl_DevicesROSE_Invoke_Handler {
	private readonly rose: HeosControl_DevicesROSE;

	public constructor(transport: IASN1Transport) {
		this.rose = new HeosControl_DevicesROSE(transport, true, this);
		const m = theHeosManager;
		m.on("deviceChanged", (dev) => this.broadcast((ctx) => this.rose.event_asnHeosDeviceChanged(new D.AsnHeosDeviceChangedArgument({ device: toAsnDevice(dev) }), ctx)));
		m.on("deviceRemoved", (id) => this.broadcast((ctx) => this.rose.event_asnHeosDeviceRemoved(new D.AsnHeosDeviceRemovedArgument({ u8sDeviceID: id }), ctx)));
		m.on("stateChanged", (link) => this.broadcast((ctx) => this.rose.event_asnHeosDeviceStateChanged(new D.AsnHeosDeviceStateChangedArgument({ state: toAsnDeviceState(link) }), ctx)));
	}

	public getLogData(): ILogData {
		return { className: this.constructor.name };
	}

	/** Sends an event to every connected WebSocket client */
	private broadcast(send: (ctx: { clientConnectionID: string; }) => void): void {
		for (const clientConnectionID of theClientConnectionManager.getClientConnectionIDs())
			send({ clientConnectionID });
	}

	public async onInvoke_asnHeosGetDevices(_argument: D.AsnHeosGetDevicesArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosGetDevicesResult> {
		return guard(() =>
			new D.AsnHeosGetDevicesResult({
				devices: theHeosManager.getDevices().map(toAsnDevice),
				states: theHeosManager.getLinks().map(toAsnDeviceState),
				inputCatalog: INPUT_CATALOG.map(toAsnInput),
			})
		);
	}

	public async onInvoke_asnHeosScan(_argument: D.AsnHeosScanArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosScanResult> {
		void theHeosManager.scan();
		return new D.AsnHeosScanResult();
	}

	public async onInvoke_asnHeosAddHost(argument: D.AsnHeosAddHostArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosAddHostResult> {
		return guard(async () => {
			await theHeosManager.addHost(argument.u8sIP);
			return new D.AsnHeosAddHostResult();
		});
	}

	public async onInvoke_asnHeosRemoveDevice(argument: D.AsnHeosRemoveDeviceArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosRemoveDeviceResult> {
		return guard(() => {
			theHeosManager.removeDevice(argument.u8sDeviceID);
			return new D.AsnHeosRemoveDeviceResult();
		});
	}

	public async onInvoke_asnHeosSelectInput(argument: D.AsnHeosSelectInputArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosSelectInputResult> {
		return guard(async () => {
			await theHeosManager.selectInput(argument.u8sDeviceID, argument.u8sInput);
			return new D.AsnHeosSelectInputResult();
		});
	}

	public async onInvoke_asnHeosSetPlayState(argument: D.AsnHeosSetPlayStateArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosSetPlayStateResult> {
		return guard(async () => {
			await theHeosManager.setPlayState(argument.u8sDeviceID, fromAsnPlayState(argument.iPlayState));
			return new D.AsnHeosSetPlayStateResult();
		});
	}

	public async onInvoke_asnHeosSetVolume(argument: D.AsnHeosSetVolumeArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosSetVolumeResult> {
		return guard(async () => {
			await theHeosManager.setVolume(argument.u8sDeviceID, argument.iVolume);
			return new D.AsnHeosSetVolumeResult();
		});
	}

	public async onInvoke_asnHeosSetAutomation(argument: D.AsnHeosSetAutomationArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosSetAutomationResult> {
		return guard(() => {
			const stored = theHeosManager.setAutomation(argument.u8sDeviceID, fromAsnAutomation(argument.automation));
			return new D.AsnHeosSetAutomationResult({ automation: toAsnAutomation(stored) });
		});
	}

	public async onInvoke_asnHeosRunAutomation(argument: D.AsnHeosRunAutomationArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosRunAutomationResult> {
		return guard(async () => {
			await theHeosManager.runAutomation(argument.u8sDeviceID, "manual");
			return new D.AsnHeosRunAutomationResult();
		});
	}

	public async onInvoke_asnHeosRefreshInputs(argument: D.AsnHeosRefreshInputsArgument, _ctx: IReceiveInvokeContext): Result<D.AsnHeosRefreshInputsResult> {
		return guard(async () => {
			const inputs = await theHeosManager.refreshInputs(argument.u8sDeviceID);
			return new D.AsnHeosRefreshInputsResult({ inputs: inputs.map(toAsnInput) });
		});
	}
}
