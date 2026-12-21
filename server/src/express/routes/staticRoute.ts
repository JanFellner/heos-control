import express from "express";
import fs from "node:fs";
import path from "node:path";

import { theConfig } from "../../globals.js";
import { IEModule } from "../expressRouter.js";

/**
 * Serves the built React client and a health probe.
 * Unknown GET paths fall back to index.html (single page app).
 */
class StaticRoute implements IEModule {
	/**
	 * Adds /health and the static file handler
	 *
	 * @param router - parent router
	 */
	public init(router: express.Router): void {
		router.get("/health", (_req, res) => {
			res.status(200).json({ ok: true });
		});
		const dir = theConfig.publicDirectory;
		router.use(express.static(dir, { index: "index.html", maxAge: "1h" }));
		router.get(/^\/(?!rest|ws|health).*/, (_req, res) => {
			const index = path.join(dir, "index.html");
			if (fs.existsSync(index))
				res.sendFile(index, { headers: { "Cache-Control": "no-store" } });
			else
				res.status(404).send("Web client not built (client/dist missing)");
		});
	}
}

export default new StaticRoute();
