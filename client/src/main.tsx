import { CssBaseline, ThemeProvider, createTheme } from "@mui/material";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { theClient } from "./api/heosClient";
import { App } from "./App";

const theme = createTheme({
	// Follows the light/dark preference of the device
	colorSchemes: { dark: true, light: true },
	shape: { borderRadius: 10 },
});

// Opens the WebSocket; the client reconnects on its own and reloads the state after every connect
void theClient.connect();

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<ThemeProvider theme={theme}>
			<CssBaseline />
			<App />
		</ThemeProvider>
	</StrictMode>,
);
