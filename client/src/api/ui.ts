// UI helpers: toasts, labels, input options
import { HeosControl_Devices as D, HeosControl_Profiles as P } from "../stub/types";

export interface IToast {
	id: number;
	message: string;
	severity: "success" | "error" | "info";
}

type ToastListener = (t: IToast) => void;
const toastListeners = new Set<ToastListener>();
let toastId = 0;

export function onToast(l: ToastListener): () => void {
	toastListeners.add(l);
	return () => toastListeners.delete(l);
}

export function toast(message: string, severity: IToast["severity"] = "info"): void {
	const t = { id: ++toastId, message, severity };
	for (const l of toastListeners)
		l(t);
}

/**
 * Runs an action and shows a toast on error (and optionally on success)
 *
 * @param fn - the action
 * @param success - message shown on success
 * @returns - true on success
 */
export async function run(fn: () => Promise<unknown>, success?: string): Promise<boolean> {
	try {
		await fn();
		if (success)
			toast(success, "success");
		return true;
	} catch (e) {
		toast((e as Error).message, "error");
		return false;
	}
}

export interface IInputOption {
	mid: string;
	name: string;
	reported: boolean;
}

/**
 * Input options for a device: reported inputs first, then the generic catalog
 *
 * @param state - runtime state of the device
 * @param catalog - generic HEOS inputs
 * @returns - options without duplicates
 */
export function inputOptions(state: D.AsnHeosDeviceState | undefined, catalog: D.AsnHeosInput[]): IInputOption[] {
	const out: IInputOption[] = [];
	const seen = new Set<string>();
	for (const i of state?.inputs ?? []) {
		out.push({ mid: i.u8sMid, name: i.u8sName, reported: true });
		seen.add(i.u8sMid);
	}
	for (const i of catalog) {
		if (!seen.has(i.u8sMid))
			out.push({ mid: i.u8sMid, name: i.u8sName, reported: false });
	}
	return out;
}

export function inputName(mid: string, catalog: D.AsnHeosInput[]): string {
	return catalog.find((i) => i.u8sMid === mid)?.u8sName ?? mid;
}

export function describeAutomation(a: D.AsnHeosAutomation, catalog: D.AsnHeosInput[]): string {
	switch (a.iMode) {
		case D.AsnHeosAutomationMode.custom: {
			const parts: string[] = [];
			if (a.u8sInput)
				parts.push(inputName(a.u8sInput, catalog));
			if (a.iVolume !== undefined)
				parts.push(`volume ${a.iVolume}`);
			return `${parts.join(", ") || "nothing"} · after ${a.iDelaySec}s`;
		}
		case D.AsnHeosAutomationMode.activeProfile:
			return `Apply active profile · after ${a.iDelaySec}s`;
		default:
			return "None";
	}
}

export function describeEntry(e: P.AsnHeosProfileEntry, catalog: D.AsnHeosInput[]): string {
	const parts: string[] = [];
	if (e.iAction === P.AsnHeosProfileAction.input)
		parts.push(inputName(e.u8sInput, catalog));
	if (e.iAction === P.AsnHeosProfileAction.stop)
		parts.push("Stop");
	if (e.iVolume !== undefined)
		parts.push(`volume ${e.iVolume}`);
	return parts.join(", ") || "–";
}

export function formatTime(d: Date | undefined): string {
	if (!d)
		return "–";
	return d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" });
}
