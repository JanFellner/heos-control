import { theClientConnectionManager, theHeosManager } from "../globals.js";
import { ILogData } from "../lib/pinoLogger.js";
import { HeosControl_SystemROSE } from "../stub/HeosControl_SystemROSE.js";
import { IHeosControl_SystemROSE_Invoke_Handler } from "../stub/HeosControl_SystemROSE_Interface.js";
import { IASN1Transport, IReceiveInvokeContext } from "../stub/TSROSEBase.js";
import { ENetUC_Common, HeosControl_System as S } from "../stub/types.js";
import { fromAsnSettings, guard, toAsnLogEntry, toAsnScanState, toAsnSettings } from "./mapping.js";

type Result<T> = Promise<T | ENetUC_Common.AsnRequestError | undefined>;

/**
 * ROSE implementation of HEOS-Control-System (settings, log, scan state)
 */
export class SystemHandler implements IHeosControl_SystemROSE_Invoke_Handler {
	private readonly rose: HeosControl_SystemROSE;

	public constructor(transport: IASN1Transport) {
		this.rose = new HeosControl_SystemROSE(transport, true, this);
		const m = theHeosManager;
		m.on("settingsChanged", (s) => this.broadcast((ctx) => this.rose.event_asnHeosSettingsChanged(new S.AsnHeosSettingsChangedArgument({ settings: toAsnSettings(s) }), ctx)));
		m.on("log", (e) => this.broadcast((ctx) => this.rose.event_asnHeosLogEntryAdded(new S.AsnHeosLogEntryAddedArgument({ entry: toAsnLogEntry(e) }), ctx)));
		m.on("scanState", (s) => this.broadcast((ctx) => this.rose.event_asnHeosScanStateChanged(new S.AsnHeosScanStateChangedArgument({ scanState: toAsnScanState(s) }), ctx)));
	}

	public getLogData(): ILogData {
		return { className: this.constructor.name };
	}

	private broadcast(send: (ctx: { clientConnectionID: string; }) => void): void {
		for (const clientConnectionID of theClientConnectionManager.getClientConnectionIDs())
			send({ clientConnectionID });
	}

	public async onInvoke_asnHeosGetSystemState(_argument: S.AsnHeosGetSystemStateArgument, _ctx: IReceiveInvokeContext): Result<S.AsnHeosGetSystemStateResult> {
		return new S.AsnHeosGetSystemStateResult({
			settings: toAsnSettings(theHeosManager.getSettings()),
			scanState: toAsnScanState(theHeosManager.scanState),
			log: theHeosManager.getLog().map(toAsnLogEntry),
		});
	}

	public async onInvoke_asnHeosSetSettings(argument: S.AsnHeosSetSettingsArgument, _ctx: IReceiveInvokeContext): Result<S.AsnHeosSetSettingsResult> {
		return guard(() => new S.AsnHeosSetSettingsResult({ settings: toAsnSettings(theHeosManager.setSettings(fromAsnSettings(argument.settings))) }));
	}
}
