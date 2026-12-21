import dotenv from "dotenv";
import { cleanEnv, makeValidator, str } from "envalid";
import fs from "node:fs";
import path from "node:path";

import { Common } from "../lib/common.js";
import { EASN1TransportEncoding } from "../stub/TSInvokeContext.js";

/**
 * Values that do not come from the environment.
 */
class StaticConfig {
	public readonly clientConnection = { client_keepalive: 30000 };
	public readonly bPrettyPrintMessages = false;
	public readonly logStatisticsOnConsole = false;
	public readonly debugObjectCreationDestruction = false;
}

interface IHeosConfig extends StaticConfig {
	// The dynamic instanceid, set when we start
	instanceID: string;
	// Persistent data (devices, profiles, settings)
	dataDirectory: string;
	// Log files and crash dumps
	logDirectory: string;
	// Log level of the pino logger
	logLevel: "error" | "warn" | "info" | "debug";
	// Name used in log lines
	econfServerFDQN: string;
	// HTTP / WebSocket listen port (TLS is offloaded by a reverse proxy)
	econfServerListenPortTCP: number;
	// Listen address, 0.0.0.0 = all
	econfServerListenIP: string;
	// Encoding the server uses for events when the client did not decide yet
	econfDefaultEncoding: EASN1TransportEncoding;
	// Folder with the built web client (served statically)
	publicDirectory: string;
	// development, staging, or production
	environment: "development" | "staging" | "production";
}

export type IConfig = IHeosConfig;

/**
 * A TCP port from 1 to 65535.
 */
const portValue = makeValidator((input: string) => {
	const value = Number(input);
	if (!Number.isInteger(value) || value < 1 || value > 65535)
		throw new Error("expected a port from 1 to 65535");
	return value;
});

/**
 * Reads HEOS_* from the environment (and an optional .env file).
 * A bad value throws before the server listens.
 */
function readConfig(): IConfig {
	const env = cleanEnv(process.env, {
		HEOS_ENVIRONMENT: str({ choices: ["development", "staging", "production"], default: "production" }),
		HEOS_DATA_DIR: str({ default: "/data" }),
		HEOS_LOG_DIR: str({ default: "" }),
		HEOS_LOG_LEVEL: str({ choices: ["error", "warn", "info", "debug"], default: "info" }),
		HEOS_HTTP_PORT: portValue({ default: 8080 }),
		HEOS_LISTEN_IP: str({ default: "0.0.0.0" }),
		HEOS_PUBLIC_DIR: str({ default: "" }),
		HEOS_DEFAULT_ENCODING: str({ choices: ["JSON", "BER"], default: "BER" }),
	});

	const dataDirectory = path.resolve(env.HEOS_DATA_DIR);
	fs.mkdirSync(dataDirectory, { recursive: true });
	const logDirectory = path.resolve(env.HEOS_LOG_DIR || path.join(dataDirectory, "log"));
	fs.mkdirSync(logDirectory, { recursive: true });

	const listenIP = env.HEOS_LISTEN_IP;
	if (!/^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(listenIP))
		throw new Error(`HEOS_LISTEN_IP is not an IPv4 address: ${listenIP}`);

	// Default: ../client/dist relative to the server package (dev layout) or ./public (container layout)
	let publicDirectory = env.HEOS_PUBLIC_DIR;
	if (!publicDirectory) {
		const candidates = [path.resolve(process.cwd(), "public"), path.resolve(process.cwd(), "..", "client", "dist")];
		publicDirectory = candidates.find((c) => fs.existsSync(path.join(c, "index.html"))) ?? candidates[0]!;
	}

	return {
		...new StaticConfig(),
		instanceID: Common.generateGUID(),
		dataDirectory,
		logDirectory,
		logLevel: env.HEOS_LOG_LEVEL as IConfig["logLevel"],
		econfServerFDQN: "heos-control",
		econfServerListenPortTCP: env.HEOS_HTTP_PORT,
		econfServerListenIP: listenIP,
		econfDefaultEncoding: env.HEOS_DEFAULT_ENCODING === "JSON" ? EASN1TransportEncoding.JSON : EASN1TransportEncoding.BER,
		publicDirectory,
		environment: env.HEOS_ENVIRONMENT as IConfig["environment"],
	};
}

/**
 * Loads .env and exposes the configuration. globals.ts constructs one instance.
 */
export class Config {
	private readonly parsed: IConfig;

	/**
	 * Loads dotenv, then reads and checks HEOS_*.
	 */
	public constructor() {
		dotenv.config({ quiet: true });
		this.parsed = readConfig();
	}

	/**
	 * The configuration the rest of the server reads.
	 */
	public get config(): IConfig {
		return this.parsed;
	}
}
