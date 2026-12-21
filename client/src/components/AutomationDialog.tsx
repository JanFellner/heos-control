import {
	Autocomplete,
	Button,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	FormControlLabel,
	Radio,
	RadioGroup,
	Stack,
	TextField,
	Typography,
} from "@mui/material";
import { useState } from "react";

import { theClient, unwrap } from "../api/heosClient";
import { IInputOption, run } from "../api/ui";
import { HeosControl_Devices as D } from "../stub/types";

interface IProps {
	device: D.AsnHeosDevice;
	options: IInputOption[];
	onClose: () => void;
}

/** Edits the power-on automation of one speaker */
export function AutomationDialog({ device, options, onClose }: IProps) {
	const a = device.automation;
	const [mode, setMode] = useState(a.iMode);
	const [input, setInput] = useState(a.u8sInput);
	const [volume, setVolume] = useState(a.iVolume === undefined ? "" : String(a.iVolume));
	const [delay, setDelay] = useState(String(a.iDelaySec));
	const [retries, setRetries] = useState(String(a.iRetries));

	const save = async () => {
		const automation = new D.AsnHeosAutomation({
			iMode: mode,
			u8sInput: input.trim(),
			iVolume: volume === "" ? undefined : Number(volume),
			iDelaySec: Number(delay) || 0,
			iRetries: Number(retries) || 1,
		});
		const ok = await run(async () =>
			unwrap(
				await theClient.devices.invoke_asnHeosSetAutomation(new D.AsnHeosSetAutomationArgument({ u8sDeviceID: device.u8sDeviceID, automation })),
				D.AsnHeosSetAutomationResult,
			), "Automation saved");
		if (ok)
			onClose();
	};

	return (
		<Dialog open onClose={onClose} fullWidth maxWidth="sm">
			<DialogTitle>Automation: {device.u8sName}</DialogTitle>
			<DialogContent>
				<Stack spacing={2} sx={{ pt: 1 }}>
					<Typography variant="body2" color="text.secondary">
						Runs as soon as the speaker is reachable on the network after power-on.
					</Typography>
					<RadioGroup value={mode} onChange={(e) => setMode(Number(e.target.value))}>
						<FormControlLabel value={D.AsnHeosAutomationMode.none} control={<Radio />} label="None" />
						<FormControlLabel value={D.AsnHeosAutomationMode.custom} control={<Radio />} label="Set input / volume" />
						<FormControlLabel value={D.AsnHeosAutomationMode.activeProfile} control={<Radio />} label="Apply active profile" />
					</RadioGroup>
					{mode === D.AsnHeosAutomationMode.custom && (
						<>
							<Autocomplete
								freeSolo
								options={options.map((o) => o.mid)}
								renderOption={(props, mid) => {
									const { key, ...rest } = props;
									const o = options.find((x) => x.mid === mid);
									return (
										<li key={key} {...rest}>
											{o?.name ?? mid}
											<Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{mid}</Typography>
										</li>
									);
								}}
								value={input}
								onInputChange={(_e, v) => setInput(v)}
								renderInput={(p) => <TextField {...p} label="Input" helperText="empty = do not switch the input" />}
							/>
							<TextField
								label="Volume"
								type="number"
								value={volume}
								onChange={(e) => setVolume(e.target.value)}
								slotProps={{ htmlInput: { min: 0, max: 100 } }}
								helperText="empty = unchanged"
							/>
						</>
					)}
					{mode !== D.AsnHeosAutomationMode.none && (
						<Stack direction="row" spacing={2}>
							<TextField
								label="Delay (s)"
								type="number"
								value={delay}
								onChange={(e) => setDelay(e.target.value)}
								slotProps={{ htmlInput: { min: 0, max: 300 } }}
								fullWidth
							/>
							<TextField
								label="Attempts (5 s apart)"
								type="number"
								value={retries}
								onChange={(e) => setRetries(e.target.value)}
								slotProps={{ htmlInput: { min: 1, max: 30 } }}
								fullWidth
							/>
						</Stack>
					)}
				</Stack>
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" onClick={() => void save()}>Save</Button>
			</DialogActions>
		</Dialog>
	);
}
