// End-to-end tests: real server process, generated node client stubs (REST + WebSocket, JSON + BER),
// simulated HEOS speakers on 127.0.0.2 / 127.0.0.3.
import assert from "node:assert/strict";
import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { MockHeosSystem } from "./mockHeos.js";
import { HeosControl_DevicesROSE } from "./stub/HeosControl_DevicesROSE.js";
import { IHeosControl_DevicesROSE_Event_Handler } from "./stub/HeosControl_DevicesROSE_Interface.js";
import { HeosControl_ProfilesROSE } from "./stub/HeosControl_ProfilesROSE.js";
import { IHeosControl_ProfilesROSE_Event_Handler } from "./stub/HeosControl_ProfilesROSE_Interface.js";
import { HeosControl_SystemROSE } from "./stub/HeosControl_SystemROSE.js";
import { IHeosControl_SystemROSE_Event_Handler } from "./stub/HeosControl_SystemROSE_Interface.js";
import { TSASN1NodeClient } from "./stub/TSASN1NodeClient.js";
import { EASN1TransportEncoding } from "./stub/TSInvokeContext.js";
import { AsnInvokeProblem } from "./stub/TSROSEBase.js";
import { ENetUC_Common, HeosControl_Devices as D, HeosControl_Profiles as P, HeosControl_System as S } from "./stub/types.js";

const PORT = 13090;
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const A = { ip: "127.0.0.2", pid: 101, name: "Workshop Left", serial: "AAA111" };
const B = { ip: "127.0.0.3", pid: 102, name: "Workshop Right", serial: "BBB222", failInputsAfterPowerOn: 1 };
const idA = `s:${A.serial}`;
const idB = `s:${B.serial}`;

const heos = new MockHeosSystem([A, B]);
let server: ChildProcess | undefined;
let serverOutput = "";
let dataDir = "";

/** Collects all server events */
class Events implements Partial<IHeosControl_DevicesROSE_Event_Handler & IHeosControl_ProfilesROSE_Event_Handler & IHeosControl_SystemROSE_Event_Handler> {
	public readonly states: D.AsnHeosDeviceState[] = [];
	public readonly devices: D.AsnHeosDevice[] = [];
	public readonly removed: string[] = [];
	public readonly profiles: P.AsnHeosProfilesChangedArgument[] = [];
	public readonly log: S.AsnHeosLogEntry[] = [];
	public onEvent_asnHeosDeviceStateChanged(a: D.AsnHeosDeviceStateChangedArgument): void {
		this.states.push(a.state);
	}
	public onEvent_asnHeosDeviceChanged(a: D.AsnHeosDeviceChangedArgument): void {
		this.devices.push(a.device);
	}
	public onEvent_asnHeosDeviceRemoved(a: D.AsnHeosDeviceRemovedArgument): void {
		this.removed.push(a.u8sDeviceID);
	}
	public onEvent_asnHeosProfilesChanged(a: P.AsnHeosProfilesChangedArgument): void {
		this.profiles.push(a);
	}
	public onEvent_asnHeosLogEntryAdded(a: S.AsnHeosLogEntryAddedArgument): void {
		this.log.push(a.entry);
	}
}

/** Client with all three interfaces */
class TestClient extends TSASN1NodeClient {
	public readonly events = new Events();
	public readonly devices: HeosControl_DevicesROSE;
	public readonly profiles: HeosControl_ProfilesROSE;
	public readonly system: HeosControl_SystemROSE;

	public constructor(transport: "rest" | "ws", encoding: EASN1TransportEncoding) {
		super(encoding);
		this.encodeContext.bAddTypes = false;
		this.defaultTimeout = 30000;
		this.setTarget(transport === "rest" ? `http://127.0.0.1:${PORT}/rest` : `ws://127.0.0.1:${PORT}/ws`);
		this.devices = new HeosControl_DevicesROSE(this, true, this.events);
		this.profiles = new HeosControl_ProfilesROSE(this, true, this.events);
		this.system = new HeosControl_SystemROSE(this, true, this.events);
	}
}

/** Unwraps an invoke result or fails with the error text */
function ok<T>(r: T | ENetUC_Common.AsnRequestError | AsnInvokeProblem | undefined, cls: new(...a: never[]) => T): T {
	if (r instanceof cls)
		return r;
	if (r instanceof ENetUC_Common.AsnRequestError)
		throw new Error(`AsnRequestError ${r.iErrorDetail}: ${r.u8sErrorString}`);
	if (r instanceof AsnInvokeProblem)
		throw new Error(`AsnInvokeProblem: ${r.details}`);
	throw new Error("no response");
}

async function waitFor(what: string, fn: () => boolean | Promise<boolean>, timeoutMs = 15000): Promise<void> {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		if (await fn())
			return;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`Timeout waiting for: ${what}\n--- server output ---\n${serverOutput.slice(-3000)}`);
}

const lastState = (c: TestClient, id: string) => c.events.states.filter((s) => s.u8sDeviceID === id).at(-1);

before(async () => {
	await heos.speakers[0]!.powerOn();
	dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "heos-control-test-"));
	fs.writeFileSync(
		path.join(dataDir, "state.json"),
		JSON.stringify({ settings: { scanIntervalSec: 30, reconnectIntervalSec: 2, triggerOnStartup: false, subnets: [], manualHosts: [A.ip, B.ip] } }),
	);
	server = spawn(process.execPath, ["index.js"], {
		cwd: serverDir,
		env: { ...process.env, HEOS_DATA_DIR: dataDir, HEOS_HTTP_PORT: String(PORT), HEOS_DISABLE_SSDP: "1", HEOS_LOG_LEVEL: "info", HEOS_PUBLIC_DIR: dataDir },
		stdio: ["ignore", "pipe", "pipe"],
	});
	server.stdout?.on("data", (d) => (serverOutput += d.toString()));
	server.stderr?.on("data", (d) => (serverOutput += d.toString()));
	await waitFor("server /health", async () => {
		if (server?.exitCode !== null)
			throw new Error(`server exited: ${serverOutput}`);
		try {
			return (await fetch(`http://127.0.0.1:${PORT}/health`)).ok;
		} catch {
			return false;
		}
	});
});

after(async () => {
	if (server && server.exitCode === null) {
		const exited = new Promise((r) => server!.once("exit", r));
		server.kill("SIGTERM");
		await exited;
	}
	await heos.stop();
	fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("HEOS control (REST)", () => {
	test("REST asnHeosGetDevices lists the powered speaker (BER)", async () => {
		const c = new TestClient("rest", EASN1TransportEncoding.BER);
		await waitFor("speaker A known and online", async () => {
			const r = ok(await c.devices.invoke_asnHeosGetDevices(new D.AsnHeosGetDevicesArgument()), D.AsnHeosGetDevicesResult);
			const st = r.states.find((s) => s.u8sDeviceID === idA);
			return st?.iConnectionState === D.AsnHeosConnectionState.online;
		});
		const r = ok(await c.devices.invoke_asnHeosGetDevices(new D.AsnHeosGetDevicesArgument()), D.AsnHeosGetDevicesResult);
		assert.equal(r.devices.length, 1);
		assert.equal(r.devices[0]!.u8sName, A.name);
		assert.equal(r.devices[0]!.iPid, A.pid);
		assert.ok(r.devices[0]!.stFirstSeen instanceof Date);
		assert.equal(r.devices[0]!.automation.iMode, D.AsnHeosAutomationMode.none);
		assert.ok(r.inputCatalog.some((i) => i.u8sMid === "inputs/aux_in_1"));
	});

	test("REST asnHeosSetSettings rejects an invalid subnet with AsnRequestError (JSON)", async () => {
		const c = new TestClient("rest", EASN1TransportEncoding.JSON);
		const cur = ok(await c.system.invoke_asnHeosGetSystemState(new S.AsnHeosGetSystemStateArgument()), S.AsnHeosGetSystemStateResult);
		const bad = new S.AsnHeosSettings({ ...cur.settings, subnets: ["10.0.0.0/8"] });
		const r = await c.system.invoke_asnHeosSetSettings(new S.AsnHeosSetSettingsArgument({ settings: bad }));
		assert.ok(r instanceof ENetUC_Common.AsnRequestError);
		assert.match(r.u8sErrorString, /\/22 to \/32/);
	});

	test("REST asnHeosSelectInput on an offline speaker fails (BER)", async () => {
		const c = new TestClient("rest", EASN1TransportEncoding.BER);
		const r = await c.devices.invoke_asnHeosSelectInput(new D.AsnHeosSelectInputArgument({ u8sDeviceID: "s:unknown", u8sInput: "inputs/aux_in_1" }));
		assert.ok(r instanceof ENetUC_Common.AsnRequestError);
		assert.equal(r.iErrorDetail, 10);
	});
});

describe("HEOS control (WebSocket)", () => {
	const c = new TestClient("ws", EASN1TransportEncoding.BER);

	after(async () => {
		await c.disconnect(true);
	});

	test("WebSocket power-on of a speaker runs its automation with retry (BER)", async () => {
		ok(await c.devices.invoke_asnHeosGetDevices(new D.AsnHeosGetDevicesArgument()), D.AsnHeosGetDevicesResult);
		const speakerB = heos.speakers[1]!;

		// B appears while already on: that is "found", not a power-on, so no automation yet
		await speakerB.powerOn();
		ok(await c.devices.invoke_asnHeosScan(new D.AsnHeosScanArgument()), D.AsnHeosScanResult);
		await waitFor("device B event", () => c.events.devices.some((d) => d.u8sDeviceID === idB));
		await waitFor("B online", () => lastState(c, idB)?.iConnectionState === D.AsnHeosConnectionState.online);

		const automation = new D.AsnHeosAutomation({
			iMode: D.AsnHeosAutomationMode.custom,
			u8sInput: "inputs/aux_in_1",
			iVolume: 35,
			iDelaySec: 0,
			iRetries: 3,
		});
		const stored = ok(await c.devices.invoke_asnHeosSetAutomation(new D.AsnHeosSetAutomationArgument({ u8sDeviceID: idB, automation })), D.AsnHeosSetAutomationResult);
		assert.equal(stored.automation.iVolume, 35);

		// Power cycle: the speaker forgets the input, the service switches it back
		await speakerB.powerOff();
		await waitFor("B offline", () => lastState(c, idB)?.iConnectionState === D.AsnHeosConnectionState.offline);
		assert.equal(speakerB.input, "");
		await speakerB.powerOn();
		// First play_input after power-on fails on purpose, the retry follows after 5 s
		await waitFor("B switched to aux_in_1", () => speakerB.input === "inputs/aux_in_1" && speakerB.volume === 35, 20000);
		assert.ok(speakerB.inputCalls.filter((i) => i === "inputs/aux_in_1").length >= 2, "retry happened");
		await waitFor("automation status ok", () => lastState(c, idB)?.iAutomationStatus === D.AsnHeosAutomationStatus.ok);
		await waitFor("now playing shows the input", () => lastState(c, idB)?.nowPlaying?.u8sMid === "inputs/aux_in_1");
		assert.ok(c.events.log.some((l) => l.u8sMessage.includes("automation done")));
	});

	test("WebSocket profile activation switches the speakers and notifies (BER)", async () => {
		const profile = new P.AsnHeosProfile({
			u8sProfileID: "",
			u8sName: "Workshop loud",
			entries: [
				new P.AsnHeosProfileEntry({ u8sDeviceID: idA, iAction: P.AsnHeosProfileAction.input, u8sInput: "inputs/aux_in_2", iVolume: 40 }),
				new P.AsnHeosProfileEntry({ u8sDeviceID: idB, iAction: P.AsnHeosProfileAction.stop, u8sInput: "" }),
			],
		});
		const saved = ok(await c.profiles.invoke_asnHeosSetProfile(new P.AsnHeosSetProfileArgument({ profile })), P.AsnHeosSetProfileResult);
		assert.ok(saved.profile.u8sProfileID.length > 0);
		const res = ok(
			await c.profiles.invoke_asnHeosActivateProfile(new P.AsnHeosActivateProfileArgument({ u8sProfileID: saved.profile.u8sProfileID })),
			P.AsnHeosActivateProfileResult,
		);
		assert.deepEqual(Array.from(res.results, (r) => r.bSuccess), [true, true]);
		assert.equal(heos.speakers[0]!.input, "inputs/aux_in_2");
		assert.equal(heos.speakers[0]!.volume, 40);
		assert.equal(heos.speakers[1]!.playState, "stop");
		await waitFor("profiles event with active id", () => c.events.profiles.some((p) => p.u8sActiveProfileID === saved.profile.u8sProfileID));
		const list = ok(await c.profiles.invoke_asnHeosGetProfiles(new P.AsnHeosGetProfilesArgument()), P.AsnHeosGetProfilesResult);
		assert.equal(list.u8sActiveProfileID, saved.profile.u8sProfileID);
	});

	test("WebSocket asnHeosRemoveDevice removes the device and its profile entries (JSON)", async () => {
		const j = new TestClient("ws", EASN1TransportEncoding.JSON);
		try {
			ok(await j.devices.invoke_asnHeosRemoveDevice(new D.AsnHeosRemoveDeviceArgument({ u8sDeviceID: idB })), D.AsnHeosRemoveDeviceResult);
			await waitFor("removed event", () => j.events.removed.includes(idB));
			const list = ok(await j.profiles.invoke_asnHeosGetProfiles(new P.AsnHeosGetProfilesArgument()), P.AsnHeosGetProfilesResult);
			assert.ok(list.profiles.every((p) => p.entries.every((e) => e.u8sDeviceID !== idB)));
		} finally {
			await j.disconnect(true);
		}
	});
});
