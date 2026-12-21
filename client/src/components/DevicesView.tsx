import SearchIcon from "@mui/icons-material/Search";
import { Box, Button, CircularProgress, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";

import { theClient, unwrap } from "../api/heosClient";
import { useStore } from "../api/store";
import { formatTime, run } from "../api/ui";
import { HeosControl_Devices as D } from "../stub/types";
import { DeviceCard } from "./DeviceCard";

/** All known speakers plus discovery controls */
export function DevicesView() {
	const devices = useStore((s) => s.devices);
	const scan = useStore((s) => s.scanState);
	const [ip, setIp] = useState("");
	const list = Object.values(devices).sort((a, b) => a.u8sName.localeCompare(b.u8sName));

	return (
		<Stack spacing={2}>
			<Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "center" } }}>
				<Button
					variant="outlined"
					startIcon={scan?.bScanning ? <CircularProgress size={16} /> : <SearchIcon />}
					disabled={scan?.bScanning}
					onClick={() => void run(async () => unwrap(await theClient.devices.invoke_asnHeosScan(new D.AsnHeosScanArgument()), D.AsnHeosScanResult))}
				>
					Discover speakers
				</Button>
				<Stack
					direction="row"
					spacing={1}
					component="form"
					onSubmit={(e) => {
						e.preventDefault();
						void run(async () => {
							unwrap(await theClient.devices.invoke_asnHeosAddHost(new D.AsnHeosAddHostArgument({ u8sIP: ip })), D.AsnHeosAddHostResult);
							setIp("");
						}, "Speaker added");
					}}
				>
					<TextField size="small" sx={{ minWidth: { sm: 280 }, flex: { xs: 1, sm: "none" } }} placeholder="IP address, e.g. 192.168.1.50" value={ip} onChange={(e) => setIp(e.target.value)} />
					<Button type="submit" disabled={!ip.trim()}>Add</Button>
				</Stack>
				<Typography variant="body2" color="text.secondary">
					{scan?.stLastScan ? `Last discovery ${formatTime(scan.stLastScan)} · ${scan.iLastScanHosts ?? 0} host(s)` : ""}
				</Typography>
			</Stack>

			{list.length === 0
				? (
					<Typography color="text.secondary" sx={{ py: 6, textAlign: "center" }}>
						No speakers found yet. Is the container running in the host network? Otherwise add a network under Settings or add an IP address.
					</Typography>
				)
				: (
					<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(330px, 1fr))" }}>
						{list.map((d) => <DeviceCard key={d.u8sDeviceID} device={d} />)}
					</Box>
				)}
		</Stack>
	);
}
