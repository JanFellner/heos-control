import cors from "cors";
import express from "express";
import http from "node:http";
import { ILogData } from "../lib/pinoLogger.js";

import { theConfig, theLogger } from "../globals.js";
import { CONF_EXIT_CODES } from "../lib/exithandler.js";
import { ERouter } from "./expressRouter.js";

/**
 * Creates the express app and the HTTP listener.
 * TLS is intentionally not handled here; it is terminated by the reverse proxy in front of the container.
 *
 * @returns - true once the server listens
 */
const expressInit = async (): Promise<boolean> => {
	const app = express();

	// BER payloads arrive as application/octet-stream, JSON payloads as application/json
	app.use(express.raw({ limit: "1mb" }));
	app.use(express.json({ limit: "1mb" }));
	app.use(cors());
	app.use("/", await ERouter.getRoutes());

	const global: ILogData = { className: "global" };
	try {
		await new Promise<void>((resolve, reject): void => {
			const server = http.createServer(app);
			server.on("error", reject);
			ERouter.setServer(server);
			server.listen(theConfig.econfServerListenPortTCP, theConfig.econfServerListenIP, (): void => {
				theLogger.info(
					`Server is running http://${theConfig.econfServerListenIP}:${theConfig.econfServerListenPortTCP}`,
					"expressInit",
					global,
				);
				resolve();
			});
		});
	} catch (e) {
		theLogger.error("failed to listen", "expressInit", global, undefined, e);
		process.exit(CONF_EXIT_CODES.EXIT_CODE_NOT_LISTENING);
	}
	return true;
};

export default expressInit;
