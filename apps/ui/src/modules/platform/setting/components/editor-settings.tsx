import { SettingsFields } from "@/modules/platform/setting/components/settings-fields";
import { CHAT_FIELDS } from "@/modules/platform/setting/model";

/**
 * The Files feature's settings: how file windows look and behave, for
 * everyone on this server. The chat composer's fields are the Sessions
 * feature's.
 */
export function EditorSettings() {
	return <SettingsFields section="editor" except={CHAT_FIELDS} />;
}
