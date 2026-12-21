// Standalone simulator for UI development without real speakers (Linux: uses 127.0.0.x loopback addresses).
//   node dist/test/runMock.js
// Control API on http://127.0.0.1:9999:
//   GET  /state                 – speaker states
//   POST /power?pid=103&on=1    – power a speaker on (on=0: off)
import http from "node:http";

import { MockHeosSystem } from "./mockHeos.js";

const system = new MockHeosSystem([
	{ ip: "127.0.0.2", pid: 101, name: "Workshop Left", model: "HEOS 3", serial: "AAA111" },
	{ ip: "127.0.0.3", pid: 102, name: "Workshop Right", model: "HEOS 3", serial: "BBB222" },
	{ ip: "127.0.0.4", pid: 103, name: "Workbench", model: "Denon Home 150", serial: "CCC333", failInputsAfterPowerOn: 1 },
]);
const initiallyOn = (process.env["MOCK_ON"] ?? "101,102").split(",").map(Number);
for (const s of system.speakers) {
	if (initiallyOn.includes(s.cfg.pid))
		await s.powerOn();
}

http.createServer(async (req, res) => {
	const url = new URL(req.url ?? "/", "http://x");
	if (url.pathname === "/power") {
		const s = system.byPid(Number(url.searchParams.get("pid")));
		if (!s) {
			res.writeHead(404).end();
			return;
		}
		if (url.searchParams.get("on") === "1")
			await s.powerOn();
		else
			await s.powerOff();
	}
	res.writeHead(200, { "Content-Type": "application/json" });
	res.end(JSON.stringify(system.speakers.map((s) => ({ pid: s.cfg.pid, name: s.cfg.name, powered: s.powered, input: s.input, volume: s.volume, playState: s.playState }))));
}).listen(9999, "127.0.0.1", () => console.log("HEOS mock: control on http://127.0.0.1:9999"));
