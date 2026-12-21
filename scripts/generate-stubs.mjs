#!/usr/bin/env node
// Generates the esnacc TypeScript stubs for server and client from interface/*.asn1.
// Compiler lookup: env ESNACC, then "esnacc" on PATH.
// Usage: node scripts/generate-stubs.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const interfaceDir = path.join(root, "interface");
const compiler = process.env.ESNACC || "esnacc";
const asn1Files = fs.readdirSync(interfaceDir).filter((f) => f.endsWith(".asn1")).map((f) => path.join(interfaceDir, f));

// [label, output folder, esnacc flags]
// -JTE: TypeScript, -j: JSON encoding support, -RTS_SERVER / -RTS_CLIENT_BROWSER / -RTS_CLIENT_NODE: ROSE runtime for that side
const targets = [
	["server", "server/src/stub", ["-JTE", "-j", "-RTS_SERVER"]],
	["client", "client/src/stub", ["-JTE", "-j", "-RTS_CLIENT_BROWSER"]],
	["tests", "server/test/stub", ["-JTE", "-j", "-RTS_CLIENT_NODE"]],
];

for (const [label, dir, flags] of targets) {
	const out = path.join(root, dir);
	fs.rmSync(out, { recursive: true, force: true });
	fs.mkdirSync(out, { recursive: true });
	const args = [...flags, "-node:26", "-comments", ...asn1Files];
	console.log(`[${label}] ${compiler} ${args.join(" ")}`);
	const r = spawnSync(compiler, args, { cwd: out, stdio: "inherit" });
	if (r.error) {
		console.error(`Could not start esnacc: ${r.error.message} (set ESNACC or put esnacc on the PATH)`);
		process.exit(1);
	}
	if (r.status !== 0) process.exit(r.status ?? 1);
}
console.log("Stubs generated.");
