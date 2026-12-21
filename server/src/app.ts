import { IELoggerSettings } from "./lib/pinoLogger.js";

import expressInit from "./express/expressInit.js";
import { theClientConnectionManager, theConfig, theHeosManager, theLogger, theLogStorage, theServer } from "./globals.js";
import { setDecoratorLogger } from "./lib/loggerdecorators.js";

const eLoggerSettings: IELoggerSettings = {
	fileLog: { logFilename: "heos-control.log", logDirectory: theConfig.logDirectory },
	consoleLog: { logConsole: true },
	infrastructure: { environment: theConfig.environment, servername: theConfig.econfServerFDQN, role: "heos-control", role_instance: 0 },
	logLevel: theConfig.logLevel,
};

theLogger.init(eLoggerSettings);
setDecoratorLogger(theLogger);
theLogStorage.init();

theClientConnectionManager.init();
theServer.init();

await expressInit();
theHeosManager.start({ ssdp: process.env["HEOS_DISABLE_SSDP"] !== "1" });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
	process.once(sig, () => {
		theHeosManager.stop();
		void theLogger.exit().finally(() => process.exit(0));
	});
}
