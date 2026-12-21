// Small observable store for the UI. The ROSE event handlers write into it, React reads it with useStore().
import { useSyncExternalStore } from "react";

import { HeosControl_Devices as D, HeosControl_Profiles as P, HeosControl_System as S } from "../stub/types";

export interface IAppState {
	connected: boolean;
	devices: Record<string, D.AsnHeosDevice>;
	states: Record<string, D.AsnHeosDeviceState>;
	inputCatalog: D.AsnHeosInput[];
	profiles: P.AsnHeosProfile[];
	activeProfileId?: string;
	settings?: S.AsnHeosSettings;
	scanState?: S.AsnHeosScanState;
	log: S.AsnHeosLogEntry[];
}

let state: IAppState = { connected: false, devices: {}, states: {}, inputCatalog: [], profiles: [], log: [] };
const listeners = new Set<() => void>();

/** Returns the current state (immutable snapshot) */
export function getState(): IAppState {
	return state;
}

/** Applies a partial update (or an updater) and notifies React */
export function update(patch: Partial<IAppState> | ((s: IAppState) => Partial<IAppState>)): void {
	state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
	for (const l of listeners)
		l();
}

function subscribe(l: () => void): () => void {
	listeners.add(l);
	return () => listeners.delete(l);
}

/**
 * React hook for a slice of the state
 *
 * @param select - selector; must return a stable value for unchanged state
 * @returns - the selected value
 */
export function useStore<T>(select: (s: IAppState) => T): T {
	return useSyncExternalStore(subscribe, () => select(state));
}
