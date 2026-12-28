import { ShieldAlert, ShieldCheck } from "lucide-react";

import { permissionModes } from "@/modules/sessions/chat/model";
import type { SessionModes } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Picker } from "@/shared/ui/picker";

/** What the agent may do without asking: Plan, Ask, Accept edits, Bypass… */
export function ModePicker({
	agent,
	native,
	value,
	disabled,
	onChange,
}: {
	agent: string | undefined;
	/** An added agent's own modes; it has no others. */
	native?: SessionModes;
	value: string | undefined;
	disabled?: boolean;
	onChange: (mode: string) => void;
}) {
	const { t } = useTranslation("sessions");
	const modes = permissionModes(agent);
	if (native?.available.length) {
		const bypass = native.available.find((mode) => mode.id === value)?.bypass;
		return (
			<Picker
				label={t("permissionModes.label")}
				icon={bypass ? <ShieldAlert className="text-warning" /> : <ShieldCheck />}
				value={value}
				disabled={disabled}
				options={native.available.map((mode) => ({
					value: mode.id,
					label: mode.name,
					description: mode.description ?? undefined,
					icon: mode.bypass ? <ShieldAlert className="text-warning" /> : <ShieldCheck />,
				}))}
				onChange={onChange}
			/>
		);
	}
	if (modes.length === 0) return null;
	const risky = modes.find((mode) => mode.id === value)?.risky;
	return (
		<Picker
			label={t("permissionModes.label")}
			icon={risky ? <ShieldAlert className="text-warning" /> : <ShieldCheck />}
			value={value}
			disabled={disabled}
			options={modes.map((mode) => ({
				value: mode.id,
				label: t(`permissionModes.${mode.id}.label`),
				description: t(`permissionModes.${mode.id}.description`),
				icon: mode.risky ? <ShieldAlert className="text-warning" /> : <ShieldCheck />,
			}))}
			onChange={onChange}
		/>
	);
}
