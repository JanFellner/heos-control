// Global singletons. Kept in one file to avoid circular imports between modules.
// Order matters: the handlers (created by theServer) read theHeosManager in their constructors.
import { HeosManager } from "./heos/heosManager.js";
import { ELogger } from "./lib/pinoLogger.js";
import { LogLocalStorage } from "./singletons/asyncLocalStorage.js";
import { ClientConnectionManager } from "./singletons/clientConnectionManager.js";
import { Config, IConfig } from "./singletons/config.js";
import { Server } from "./singletons/server.js";

export const theConfig: IConfig = new Config().config;
export const theLogger = new ELogger();
export const theLogStorage = LogLocalStorage.getInstance();
export const theHeosManager = new HeosManager(theConfig.dataDirectory, (e) => {
	const fn = e.level === "error" ? theLogger.error : e.level === "warn" ? theLogger.warn : theLogger.info;
	fn.call(theLogger, e.message, "heos", { className: "HeosManager" });
});
export const theClientConnectionManager = ClientConnectionManager.getInstance();
export const theServer = Server.getInstance();

theServer.setClientConnectionHandler(theClientConnectionManager);
theServer.setLogger(theLogger);
