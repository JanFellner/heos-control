import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev: the UI runs on :5173 and proxies the ROSE endpoints to the server (default :8080)
const backend = process.env["HEOS_BACKEND"] ?? "http://localhost:8080";

export default defineConfig({
	plugins: [react()],
	server: {
		host: "0.0.0.0",
		proxy: {
			"/ws": { target: backend.replace(/^http/, "ws"), ws: true },
			"/rest": backend,
		},
	},
	build: { outDir: "dist", sourcemap: true, chunkSizeWarningLimit: 1500 },
});
