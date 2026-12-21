import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import InputIcon from "@mui/icons-material/Input";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import RefreshIcon from "@mui/icons-material/Refresh";
import StopIcon from "@mui/icons-material/Stop";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import {
	Avatar,
	Box,
	Button,
	Card,
	CardActions,
	CardContent,
	CardHeader,
	Chip,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	IconButton,
	MenuItem,
	Select,
	Slider,
	Stack,
	Tooltip,
	Typography,
} from "@mui/material";
import { useEffect, useState } from "react";

import { theClient, unwrap } from "../api/heosClient";
import { useStore } from "../api/store";
import { describeAutomation, formatTime, inputName, inputOptions, run } from "../api/ui";
import { HeosControl_Devices as D } from "../stub/types";
import { AutomationDialog } from "./AutomationDialog";

const automationChip: Record<number, { label: string; color: "default" | "success" | "error" | "warning"; }> = {
	[D.AsnHeosAutomationStatus.waiting]: { label: "running", color: "warning" },
	[D.AsnHeosAutomationStatus.ok]: { label: "done", color: "success" },
	[D.AsnHeosAutomationStatus.failed]: { label: "failed", color: "error" },
	[D.AsnHeosAutomationStatus.aborted]: { label: "aborted", color: "default" },
};

/** One speaker: status, now playing, transport, volume, input and automation */
export function DeviceCard({ device }: { device: D.AsnHeosDevice; }) {
	const id = device.u8sDeviceID;
	const state = useStore((s) => s.states[id]);
	const catalog = useStore((s) => s.inputCatalog);
	const options = inputOptions(state, catalog);
	const online = state?.iConnectionState === D.AsnHeosConnectionState.online;
	const np = state?.nowPlaying;
	// For inputs HEOS reports the input name (inputs/aux_in_1) – show the readable name instead
	const readable = (v?: string) => (v?.startsWith("inputs/") ? inputName(v, catalog) : v);
	const npTitle = readable(np?.u8sSong || np?.u8sStation) || "Nothing";
	const npSub = [np?.u8sArtist, np?.u8sAlbum].filter(Boolean).join(" · ") || (np?.u8sMid && readable(np.u8sMid) !== npTitle ? readable(np.u8sMid) : "");

	const [input, setInput] = useState(device.automation.u8sInput || options[0]?.mid || "");
	const [volume, setVolume] = useState<number | null>(null);
	const [automationOpen, setAutomationOpen] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	// Show the device volume unless the user is dragging the slider
	useEffect(() => setVolume(null), [state?.iVolume]);

	const status = online
		? <Chip size="small" color="success" label="online" />
		: state?.iConnectionState === D.AsnHeosConnectionState.connecting
		? <Chip size="small" color="warning" label="connecting" />
		: <Chip size="small" variant="outlined" label="offline" />;
	const auto = state && automationChip[state.iAutomationStatus];

	const playState = (s: D.AsnHeosPlayState) =>
		run(async () => unwrap(await theClient.devices.invoke_asnHeosSetPlayState(new D.AsnHeosSetPlayStateArgument({ u8sDeviceID: id, iPlayState: s })), D.AsnHeosSetPlayStateResult));

	return (
		<Card variant="outlined" sx={{ opacity: online ? 1 : 0.7, display: "flex", flexDirection: "column" }}>
			<CardHeader
				title={device.u8sName}
				subheader={`${device.u8sModel} · ${device.u8sIP}`}
				action={status}
				sx={{ pb: 0 }}
			/>
			<CardContent sx={{ flexGrow: 1 }}>
				<Stack spacing={2}>
					<Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minHeight: 48 }}>
						<Avatar variant="rounded" src={np?.u8sImageUrl} sx={{ bgcolor: "action.hover" }}>
							<InputIcon />
						</Avatar>
						<Box sx={{ minWidth: 0 }}>
							{online
								? (
									<>
										<Typography noWrap sx={{ fontWeight: 500 }}>{npTitle}</Typography>
										<Typography noWrap variant="body2" color="text.secondary">{npSub}</Typography>
									</>
								)
								: <Typography variant="body2" color="text.secondary">last seen {formatTime(device.stLastSeen)}</Typography>}
						</Box>
					</Stack>

					<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
						<IconButton disabled={!online} color={state?.iPlayState === D.AsnHeosPlayState.play ? "primary" : "default"} onClick={() => void playState(D.AsnHeosPlayState.play)}>
							<PlayArrowIcon />
						</IconButton>
						<IconButton disabled={!online} onClick={() => void playState(D.AsnHeosPlayState.pause)}>
							<PauseIcon />
						</IconButton>
						<IconButton disabled={!online} onClick={() => void playState(D.AsnHeosPlayState.stop)}>
							<StopIcon />
						</IconButton>
						<VolumeUpIcon fontSize="small" sx={{ ml: 1, color: "text.secondary" }} />
						<Slider
							size="small"
							disabled={!online || state?.iVolume === undefined}
							value={volume ?? state?.iVolume ?? 0}
							onChange={(_e, v) => setVolume(v as number)}
							onChangeCommitted={(_e, v) =>
								void run(async () => unwrap(await theClient.devices.invoke_asnHeosSetVolume(new D.AsnHeosSetVolumeArgument({ u8sDeviceID: id, iVolume: v as number })), D.AsnHeosSetVolumeResult))}
							valueLabelDisplay="auto"
						/>
					</Stack>

					<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
						<Select size="small" sx={{ flex: 1, minWidth: 0 }} value={options.some((o) => o.mid === input) ? input : ""} onChange={(e) => setInput(e.target.value)} disabled={!online} displayEmpty>
							{options.map((o) => (
								<MenuItem key={o.mid} value={o.mid}>
									{o.name}
									{o.reported ? " ✓" : ""}
								</MenuItem>
							))}
						</Select>
						<Button
							variant="contained"
							sx={{ flexShrink: 0 }}
							disabled={!online || !input}
							onClick={() =>
								void run(async () => unwrap(await theClient.devices.invoke_asnHeosSelectInput(new D.AsnHeosSelectInputArgument({ u8sDeviceID: id, u8sInput: input })), D.AsnHeosSelectInputResult))}
						>
							Switch
						</Button>
						<Tooltip title="Ask the speaker for its inputs">
							<span>
								<IconButton
									disabled={!online}
									onClick={() =>
										void run(async () => {
											const r = unwrap(await theClient.devices.invoke_asnHeosRefreshInputs(new D.AsnHeosRefreshInputsArgument({ u8sDeviceID: id })), D.AsnHeosRefreshInputsResult);
											if (!r.inputs.length)
												throw new Error("The speaker reports no inputs – using the default list");
										}, "Inputs updated")}
								>
									<RefreshIcon />
								</IconButton>
							</span>
						</Tooltip>
					</Stack>

					<Box>
						<Typography variant="caption" color="text.secondary">On power-on</Typography>
						<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
							<Typography variant="body2">{describeAutomation(device.automation, catalog)}</Typography>
							{auto && <Chip size="small" color={auto.color} label={auto.label} />}
						</Stack>
					</Box>
				</Stack>
			</CardContent>
			<CardActions>
				<Button size="small" onClick={() => setAutomationOpen(true)}>Automation</Button>
				<Button
					size="small"
					disabled={!online || device.automation.iMode === D.AsnHeosAutomationMode.none}
					onClick={() =>
						void run(async () => unwrap(await theClient.devices.invoke_asnHeosRunAutomation(new D.AsnHeosRunAutomationArgument({ u8sDeviceID: id })), D.AsnHeosRunAutomationResult), "Automation done")}
				>
					Run now
				</Button>
				<Box sx={{ flexGrow: 1 }} />
				<Tooltip title="Forget speaker">
					<IconButton size="small" color="error" onClick={() => setConfirmDelete(true)}>
						<DeleteOutlinedIcon />
					</IconButton>
				</Tooltip>
			</CardActions>

			{automationOpen && <AutomationDialog device={device} options={options} onClose={() => setAutomationOpen(false)} />}
			<Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)}>
				<DialogTitle>Remove {device.u8sName}?</DialogTitle>
				<DialogContent>
					<Typography>The automation and profile entries of this speaker are lost. If it is powered on, the next discovery finds it again.</Typography>
				</DialogContent>
				<DialogActions>
					<Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
					<Button
						color="error"
						variant="contained"
						onClick={() =>
							void run(async () => unwrap(await theClient.devices.invoke_asnHeosRemoveDevice(new D.AsnHeosRemoveDeviceArgument({ u8sDeviceID: id })), D.AsnHeosRemoveDeviceResult), "Speaker removed")}
					>
						Remove
					</Button>
				</DialogActions>
			</Dialog>
		</Card>
	);
}
