import { Button, Card, CardContent, FormControlLabel, Stack, Switch, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";

import { theClient, unwrap } from "../api/heosClient";
import { useStore } from "../api/store";
import { run } from "../api/ui";
import { HeosControl_System as S } from "../stub/types";

const lines = (v: string): string[] => v.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

/** Server settings */
export function SettingsView() {
	const settings = useStore((s) => s.settings);
	const [scan, setScan] = useState("");
	const [reconnect, setReconnect] = useState("");
	const [startup, setStartup] = useState(false);
	const [subnets, setSubnets] = useState("");
	const [hosts, setHosts] = useState("");

	useEffect(() => {
		if (!settings)
			return;
		setScan(String(settings.iScanIntervalSec));
		setReconnect(String(settings.iReconnectIntervalSec));
		setStartup(settings.bTriggerOnStartup);
		setSubnets(Array.from(settings.subnets).join("\n"));
		setHosts(Array.from(settings.manualHosts).join("\n"));
	}, [settings]);

	if (!settings)
		return null;

	const save = () =>
		run(async () => {
			const s = new S.AsnHeosSettings({
				iScanIntervalSec: Number(scan),
				iReconnectIntervalSec: Number(reconnect),
				bTriggerOnStartup: startup,
				subnets: lines(subnets),
				manualHosts: lines(hosts),
			});
			unwrap(await theClient.system.invoke_asnHeosSetSettings(new S.AsnHeosSetSettingsArgument({ settings: s })), S.AsnHeosSetSettingsResult);
		}, "Settings saved");

	return (
		<Card variant="outlined" sx={{ maxWidth: 680 }}>
			<CardContent>
				<Stack spacing={2.5}>
					<Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
						<TextField label="Discovery interval (s)" type="number" value={scan} onChange={(e) => setScan(e.target.value)} helperText="at least 30" fullWidth />
						<TextField
							label="Probe powered-off speakers every (s)"
							type="number"
							value={reconnect}
							onChange={(e) => setReconnect(e.target.value)}
							helperText="how fast the automation reacts after power-on"
							fullWidth
						/>
					</Stack>
					<FormControlLabel
						control={<Switch checked={startup} onChange={(e) => setStartup(e.target.checked)} />}
						label="Also run automations for speakers that are already on when the service starts"
					/>
					<TextField
						label="Networks for the TCP scan"
						multiline
						minRows={2}
						value={subnets}
						onChange={(e) => setSubnets(e.target.value)}
						placeholder="192.168.20.0/24"
						helperText="CIDR /22 to /32, one per line – needed when SSDP does not get through (e.g. another VLAN)"
					/>
					<TextField label="Fixed IPs" multiline minRows={2} value={hosts} onChange={(e) => setHosts(e.target.value)} helperText="one per line" />
					<Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
						<Button variant="contained" onClick={() => void save()}>Save</Button>
						<Typography variant="body2" color="text.secondary">Tip: create DHCP reservations for the speakers.</Typography>
					</Stack>
				</Stack>
			</CardContent>
		</Card>
	);
}
