// Discovery of HEOS devices: SSDP (active M-SEARCH and passive NOTIFY) and a TCP scan of configured subnets.
// SSDP needs the container in the host network (multicast); the subnet scan also works across VLANs.
import dgram from "node:dgram";
import net from "node:net";

import { HEOS_PORT } from "./heosConnection.js";

const SSDP_ADDR = "239.255.255.250";
const SSDP_PORT = 1900;
const ST = "urn:schemas-denon-com:device:ACT-Denon:1";
const isHeos = (txt: string): boolean => /ACT-Denon|HEOS/i.test(txt);

/**
 * Sends M-SEARCH and collects the addresses of HEOS devices that answer
 *
 * @param timeoutMs - how long to collect answers
 * @returns - IPv4 addresses
 */
export function ssdpSearch(timeoutMs = 3000): Promise<string[]> {
	return new Promise((resolve) => {
		const found = new Set<string>();
		let finished = false;
		let sock: dgram.Socket;
		try {
			sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
		} catch {
			resolve([]);
			return;
		}
		const done = (): void => {
			if (finished)
				return;
			finished = true;
			try {
				sock.close();
			} catch {
				// already closed
			}
			resolve([...found]);
		};
		sock.on("error", done);
		sock.on("message", (msg, rinfo) => {
			if (isHeos(msg.toString()))
				found.add(rinfo.address);
		});
		sock.bind(0, () => {
			const m = Buffer.from(
				["M-SEARCH * HTTP/1.1", `HOST: ${SSDP_ADDR}:${SSDP_PORT}`, "MAN: \"ssdp:discover\"", "MX: 2", `ST: ${ST}`, "", ""].join("\r\n"),
			);
			for (let i = 0; i < 3; i++) {
				setTimeout(() => {
					if (!finished)
						sock.send(m, SSDP_PORT, SSDP_ADDR, () => {});
				}, i * 400);
			}
			setTimeout(done, timeoutMs);
		});
	});
}

/**
 * Listens for ssdp:alive NOTIFY messages. HEOS devices announce themselves right after booting,
 * which gives a faster power-on detection than the reconnect timer.
 *
 * @param onHost - called with the sender address
 * @param onError - called if the listener cannot be set up
 * @returns - the socket (close it to stop listening)
 */
export function ssdpListen(onHost: (ip: string) => void, onError: (msg: string) => void): dgram.Socket {
	const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
	sock.on("error", (e) => {
		onError(`SSDP listener not available: ${e.message}`);
		try {
			sock.close();
		} catch {
			// ignore
		}
	});
	sock.on("message", (msg, rinfo) => {
		const t = msg.toString();
		if (t.startsWith("NOTIFY") && /ssdp:alive/i.test(t) && isHeos(t))
			onHost(rinfo.address);
	});
	sock.bind(SSDP_PORT, () => {
		try {
			sock.addMembership(SSDP_ADDR);
		} catch (e) {
			onError(`SSDP multicast join failed: ${(e as Error).message}`);
		}
	});
	return sock;
}

const ipToInt = (ip: string): number => ip.split(".").reduce((a, o) => ((a << 8) + Number(o)) >>> 0, 0);
const intToIp = (n: number): string => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");

/**
 * Expands an IPv4 address or CIDR range (/22 to /32) into host addresses.
 * Throws for invalid input; also used to validate settings.
 *
 * @param cidr - e.g. 192.168.20.0/24 or 192.168.20.17
 * @returns - host addresses (network and broadcast excluded for ranges larger than /31)
 */
export function cidrHosts(cidr: string): string[] {
	const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/.exec(String(cidr).trim());
	if (!m || m[1]!.split(".").some((o) => Number(o) > 255))
		throw new Error(`Invalid address: ${cidr}`);
	const bits = m[2] === undefined ? 32 : Number(m[2]);
	if (bits < 22 || bits > 32)
		throw new Error(`Network ${cidr}: only /22 to /32 allowed`);
	const size = 2 ** (32 - bits);
	const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
	const base = (ipToInt(m[1]!) & mask) >>> 0;
	const [from, to] = size <= 2 ? [0, size] : [1, size - 1];
	const hosts: string[] = [];
	for (let i = from; i < to; i++)
		hosts.push(intToIp(base + i));
	return hosts;
}

/**
 * Checks if the HEOS CLI port answers on a host
 *
 * @param host - IPv4 address
 * @param timeoutMs - connect timeout
 * @returns - true if the port is open
 */
export function probePort(host: string, timeoutMs = 700): Promise<boolean> {
	return new Promise((resolve) => {
		const s = net.createConnection({ host, port: HEOS_PORT });
		const t = setTimeout(() => {
			s.destroy();
			resolve(false);
		}, timeoutMs);
		s.on("connect", () => {
			clearTimeout(t);
			s.destroy();
			resolve(true);
		});
		s.on("error", () => {
			clearTimeout(t);
			resolve(false);
		});
	});
}

/**
 * Probes all hosts of the given ranges in parallel
 *
 * @param cidrs - ranges or single addresses
 * @param concurrency - parallel probes
 * @returns - hosts with an open HEOS CLI port
 */
export async function scanSubnets(cidrs: string[], concurrency = 64): Promise<string[]> {
	const hosts = [...new Set(cidrs.flatMap((c) => cidrHosts(c)))];
	const found: string[] = [];
	let idx = 0;
	const worker = async (): Promise<void> => {
		while (idx < hosts.length) {
			const h = hosts[idx++]!;
			if (await probePort(h))
				found.push(h);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, hosts.length) }, worker));
	return found;
}
