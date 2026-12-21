import SpeakerIcon from "@mui/icons-material/Speaker";
import { Alert, AppBar, Box, Chip, Container, Snackbar, Tab, Tabs, Toolbar, Typography } from "@mui/material";
import { useEffect, useState } from "react";

import { useStore } from "./api/store";
import { IToast, onToast } from "./api/ui";
import { DevicesView } from "./components/DevicesView";
import { LogView } from "./components/LogView";
import { ProfilesView } from "./components/ProfilesView";
import { SettingsView } from "./components/SettingsView";

const TABS = ["Speakers", "Profiles", "Settings", "Log"] as const;

export function App() {
	const connected = useStore((s) => s.connected);
	const activeName = useStore((s) => s.profiles.find((p) => p.u8sProfileID === s.activeProfileId)?.u8sName);
	const [tab, setTab] = useState(() => Math.max(0, TABS.indexOf(decodeURIComponent(location.hash.slice(1)) as typeof TABS[number])));
	const [toast, setToast] = useState<IToast | null>(null);

	useEffect(() => onToast(setToast), []);
	useEffect(() => {
		history.replaceState(null, "", `#${TABS[tab]}`);
	}, [tab]);

	return (
		<Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
			<AppBar position="sticky" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: "divider" }}>
				<Toolbar sx={{ gap: 1.5 }}>
					<SpeakerIcon color="primary" />
					<Typography variant="h6" noWrap sx={{ display: { xs: "none", sm: "block" } }}>HEOS Control</Typography>
					<Box sx={{ flexGrow: 1 }} />
					{activeName && <Chip size="small" color="primary" variant="outlined" label={activeName} sx={{ maxWidth: 180 }} />}
					<Chip size="small" color={connected ? "success" : "error"} label={connected ? "connected" : "disconnected"} />
				</Toolbar>
				<Tabs value={tab} onChange={(_e, v: number) => setTab(v)} variant="scrollable" allowScrollButtonsMobile>
					{TABS.map((t) => <Tab key={t} label={t} />)}
				</Tabs>
			</AppBar>
			<Container maxWidth="xl" sx={{ py: 3 }}>
				{tab === 0 && <DevicesView />}
				{tab === 1 && <ProfilesView />}
				{tab === 2 && <SettingsView />}
				{tab === 3 && <LogView />}
			</Container>
			<Snackbar
				key={toast?.id}
				open={!!toast}
				autoHideDuration={toast?.severity === "error" ? 8000 : 3000}
				onClose={() => setToast(null)}
				anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
			>
				<Alert severity={toast?.severity ?? "info"} variant="filled" onClose={() => setToast(null)}>{toast?.message}</Alert>
			</Snackbar>
		</Box>
	);
}
