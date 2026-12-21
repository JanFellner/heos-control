import { Card, List, ListItem, ListItemText, Typography } from "@mui/material";

import { useStore } from "../api/store";
import { formatTime } from "../api/ui";
import { HeosControl_System as S } from "../stub/types";

const color: Record<number, string> = {
	[S.AsnHeosLogLevel.info]: "text.primary",
	[S.AsnHeosLogLevel.warn]: "warning.main",
	[S.AsnHeosLogLevel.error]: "error.main",
};

/** Event log, newest first */
export function LogView() {
	const log = useStore((s) => s.log);
	if (!log.length)
		return <Typography color="text.secondary">No entries.</Typography>;
	return (
		<Card variant="outlined">
			<List dense disablePadding>
				{[...log].reverse().map((e, i) => (
					<ListItem key={`${e.stTime.getTime()}-${i}`} divider>
						<ListItemText
							primary={e.u8sMessage}
							secondary={formatTime(e.stTime)}
							slotProps={{ primary: { sx: { color: color[e.iLevel], fontFamily: "ui-monospace, Consolas, monospace", fontSize: 13 } } }}
						/>
					</ListItem>
				))}
			</List>
		</Card>
	);
}
