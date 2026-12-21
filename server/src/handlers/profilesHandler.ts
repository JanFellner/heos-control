import { theClientConnectionManager, theHeosManager } from "../globals.js";
import { ILogData } from "../lib/pinoLogger.js";
import { HeosControl_ProfilesROSE } from "../stub/HeosControl_ProfilesROSE.js";
import { IHeosControl_ProfilesROSE_Invoke_Handler } from "../stub/HeosControl_ProfilesROSE_Interface.js";
import { IASN1Transport, IReceiveInvokeContext } from "../stub/TSROSEBase.js";
import { ENetUC_Common, HeosControl_Profiles as P } from "../stub/types.js";
import { fromAsnProfile, guard, toAsnProfile } from "./mapping.js";

type Result<T> = Promise<T | ENetUC_Common.AsnRequestError | undefined>;

/**
 * ROSE implementation of HEOS-Control-Profiles
 */
export class ProfilesHandler implements IHeosControl_ProfilesROSE_Invoke_Handler {
	private readonly rose: HeosControl_ProfilesROSE;

	public constructor(transport: IASN1Transport) {
		this.rose = new HeosControl_ProfilesROSE(transport, true, this);
		theHeosManager.on("profilesChanged", () => {
			const arg = new P.AsnHeosProfilesChangedArgument({
				profiles: theHeosManager.getProfiles().map(toAsnProfile),
				u8sActiveProfileID: theHeosManager.getActiveProfileId() ?? undefined,
			});
			for (const clientConnectionID of theClientConnectionManager.getClientConnectionIDs())
				this.rose.event_asnHeosProfilesChanged(arg, { clientConnectionID });
		});
	}

	public getLogData(): ILogData {
		return { className: this.constructor.name };
	}

	public async onInvoke_asnHeosGetProfiles(_argument: P.AsnHeosGetProfilesArgument, _ctx: IReceiveInvokeContext): Result<P.AsnHeosGetProfilesResult> {
		return new P.AsnHeosGetProfilesResult({
			profiles: theHeosManager.getProfiles().map(toAsnProfile),
			u8sActiveProfileID: theHeosManager.getActiveProfileId() ?? undefined,
		});
	}

	public async onInvoke_asnHeosSetProfile(argument: P.AsnHeosSetProfileArgument, _ctx: IReceiveInvokeContext): Result<P.AsnHeosSetProfileResult> {
		return guard(() => new P.AsnHeosSetProfileResult({ profile: toAsnProfile(theHeosManager.saveProfile(fromAsnProfile(argument.profile))) }));
	}

	public async onInvoke_asnHeosDeleteProfile(argument: P.AsnHeosDeleteProfileArgument, _ctx: IReceiveInvokeContext): Result<P.AsnHeosDeleteProfileResult> {
		return guard(() => {
			theHeosManager.deleteProfile(argument.u8sProfileID);
			return new P.AsnHeosDeleteProfileResult();
		});
	}

	public async onInvoke_asnHeosActivateProfile(argument: P.AsnHeosActivateProfileArgument, _ctx: IReceiveInvokeContext): Result<P.AsnHeosActivateProfileResult> {
		return guard(async () => {
			const results = await theHeosManager.activateProfile(argument.u8sProfileID || undefined);
			return new P.AsnHeosActivateProfileResult({
				results: results.map((r) => new P.AsnHeosProfileApplyResult({ u8sDeviceID: r.deviceId, bSuccess: r.ok, u8sError: r.error })),
			});
		});
	}
}
