import {
	Autocomplete,
	Button,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	MenuItem,
	Select,
	Stack,
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableRow,
	TextField,
} from "@mui/material";
import { useState } from "react";

import { theClient, unwrap } from "../api/heosClient";
import { useStore } from "../api/store";
import { inputOptions, run } from "../api/ui";
import { HeosControl_Profiles as P } from "../stub/types";

interface IRow {
	action: P.AsnHeosProfileAction | -1; // -1 = speaker not part of the profile
	input: string;
	volume: string;
}

/** Creates or edits a profile: one row per known speaker */
export function ProfileDialog({ profile, onClose }: { profile?: P.AsnHeosProfile; onClose: () => void; }) {
	const devices = useStore((s) => s.devices);
	const states = useStore((s) => s.states);
	const catalog = useStore((s) => s.inputCatalog);
	const list = Object.values(devices).sort((a, b) => a.u8sName.localeCompare(b.u8sName));
	const [name, setName] = useState(profile?.u8sName ?? "");
	const [rows, setRows] = useState<Record<string, IRow>>(() =>
		Object.fromEntries(list.map((d) => {
			const e = profile?.entries.find((x) => x.u8sDeviceID === d.u8sDeviceID);
			return [d.u8sDeviceID, {
				action: e ? e.iAction : -1,
				input: e?.u8sInput || "inputs/aux_in_1",
				volume: e?.iVolume === undefined ? "" : String(e.iVolume),
			}];
		}))
	);
	const setRow = (id: string, patch: Partial<IRow>) => setRows((r) => ({ ...r, [id]: { ...r[id]!, ...patch } }));

	const save = async () => {
		const entries = Object.entries(rows)
			.filter(([, r]) => r.action !== -1 || r.volume !== "")
			.map(([id, r]) =>
				new P.AsnHeosProfileEntry({
					u8sDeviceID: id,
					iAction: r.action === -1 ? P.AsnHeosProfileAction.none : r.action,
					u8sInput: r.action === P.AsnHeosProfileAction.input ? r.input.trim() : "",
					iVolume: r.volume === "" ? undefined : Number(r.volume),
				})
			);
		const p = new P.AsnHeosProfile({ u8sProfileID: profile?.u8sProfileID ?? "", u8sName: name.trim(), entries });
		const ok = await run(async () => unwrap(await theClient.profiles.invoke_asnHeosSetProfile(new P.AsnHeosSetProfileArgument({ profile: p })), P.AsnHeosSetProfileResult), "Profile saved");
		if (ok)
			onClose();
	};

	return (
		<Dialog open onClose={onClose} fullWidth maxWidth="md">
			<DialogTitle>{profile ? "Edit profile" : "New profile"}</DialogTitle>
			<DialogContent>
				<Stack spacing={2} sx={{ pt: 1 }}>
					<TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
					<Table size="small">
						<TableHead>
							<TableRow>
								<TableCell>Speaker</TableCell>
								<TableCell>Action</TableCell>
								<TableCell>Input</TableCell>
								<TableCell width={110}>Volume</TableCell>
							</TableRow>
						</TableHead>
						<TableBody>
							{list.map((d) => {
								const r = rows[d.u8sDeviceID]!;
								return (
									<TableRow key={d.u8sDeviceID}>
										<TableCell>{d.u8sName}</TableCell>
										<TableCell>
											<Select size="small" value={r.action} onChange={(e) => setRow(d.u8sDeviceID, { action: Number(e.target.value) })}>
												<MenuItem value={-1}>do not change</MenuItem>
												<MenuItem value={P.AsnHeosProfileAction.input}>Input</MenuItem>
												<MenuItem value={P.AsnHeosProfileAction.stop}>Stop</MenuItem>
											</Select>
										</TableCell>
										<TableCell sx={{ minWidth: 200 }}>
											{r.action === P.AsnHeosProfileAction.input && (
												<Autocomplete
													freeSolo
													size="small"
													options={inputOptions(states[d.u8sDeviceID], catalog).map((o) => o.mid)}
													value={r.input}
													onInputChange={(_e, v) => setRow(d.u8sDeviceID, { input: v })}
													renderInput={(p) => <TextField {...p} />}
												/>
											)}
										</TableCell>
										<TableCell>
											<TextField
												size="small"
												type="number"
												placeholder="–"
												value={r.volume}
												onChange={(e) => setRow(d.u8sDeviceID, { volume: e.target.value })}
												slotProps={{ htmlInput: { min: 0, max: 100 } }}
											/>
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
				</Stack>
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" disabled={!name.trim()} onClick={() => void save()}>Save</Button>
			</DialogActions>
		</Dialog>
	);
}
