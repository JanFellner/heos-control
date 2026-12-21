import AddIcon from "@mui/icons-material/Add";
import {
	Box,
	Button,
	Card,
	CardActions,
	CardContent,
	CardHeader,
	Chip,
	List,
	ListItem,
	ListItemText,
	Stack,
	Typography,
} from "@mui/material";
import { useState } from "react";

import { theClient, unwrap } from "../api/heosClient";
import { useStore } from "../api/store";
import { describeEntry, run, toast } from "../api/ui";
import { HeosControl_Profiles as P } from "../stub/types";
import { ProfileDialog } from "./ProfileDialog";

/** Profiles: list, activate, edit */
export function ProfilesView() {
	const profiles = useStore((s) => s.profiles);
	const active = useStore((s) => s.activeProfileId);
	const devices = useStore((s) => s.devices);
	const catalog = useStore((s) => s.inputCatalog);
	const [edit, setEdit] = useState<P.AsnHeosProfile | "new" | null>(null);

	const activate = (id?: string) =>
		run(async () => {
			const r = unwrap(await theClient.profiles.invoke_asnHeosActivateProfile(new P.AsnHeosActivateProfileArgument({ u8sProfileID: id })), P.AsnHeosActivateProfileResult);
			const failed = Array.from(r.results).filter((x) => !x.bSuccess);
			if (failed.length)
				toast(`Not applied: ${failed.map((f) => `${devices[f.u8sDeviceID]?.u8sName ?? f.u8sDeviceID} (${f.u8sError})`).join(", ")}`, "info");
			else
				toast(id ? "Profile activated" : "No profile active", "success");
		});

	return (
		<Stack spacing={2}>
			<Stack direction="row" spacing={1}>
				<Button variant="contained" startIcon={<AddIcon />} onClick={() => setEdit("new")} disabled={!Object.keys(devices).length}>
					New profile
				</Button>
				<Button disabled={!active} onClick={() => void activate(undefined)}>No active profile</Button>
			</Stack>
			<Typography variant="body2" color="text.secondary">
				Activating applies the profile to all speakers that are on. Speakers with the automation "Apply active profile" take their entry on the next power-on.
			</Typography>
			{profiles.length === 0 && <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>No profiles yet.</Typography>}
			<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
				{profiles.map((p) => {
					const isActive = p.u8sProfileID === active;
					return (
						<Card key={p.u8sProfileID} variant="outlined" sx={{ borderColor: isActive ? "primary.main" : undefined }}>
							<CardHeader title={p.u8sName} action={isActive ? <Chip size="small" color="primary" label="active" /> : undefined} sx={{ pb: 0 }} />
							<CardContent sx={{ py: 0 }}>
								<List dense>
									{p.entries.map((e) => (
										<ListItem key={e.u8sDeviceID} disableGutters>
											<ListItemText primary={devices[e.u8sDeviceID]?.u8sName ?? e.u8sDeviceID} secondary={describeEntry(e, catalog)} />
										</ListItem>
									))}
									{p.entries.length === 0 && <Typography variant="body2" color="text.secondary">No entries</Typography>}
								</List>
							</CardContent>
							<CardActions>
								<Button size="small" variant={isActive ? "outlined" : "contained"} onClick={() => void activate(p.u8sProfileID)}>
									{isActive ? "Apply again" : "Activate"}
								</Button>
								<Button size="small" onClick={() => setEdit(p)}>Edit</Button>
								<Box sx={{ flexGrow: 1 }} />
								<Button
									size="small"
									color="error"
									onClick={() =>
										void run(async () => unwrap(await theClient.profiles.invoke_asnHeosDeleteProfile(new P.AsnHeosDeleteProfileArgument({ u8sProfileID: p.u8sProfileID })), P.AsnHeosDeleteProfileResult), "Profile removed")}
								>
									Remove
								</Button>
							</CardActions>
						</Card>
					);
				})}
			</Box>
			{edit && <ProfileDialog profile={edit === "new" ? undefined : edit} onClose={() => setEdit(null)} />}
		</Stack>
	);
}
