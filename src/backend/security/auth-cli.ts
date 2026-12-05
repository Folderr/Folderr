import { loadConfig } from "../handlers/config-handler.js";
import { connect } from "../Structures/Database/connection.js";
import { createAuth } from "./better-auth.js";

const config = loadConfig();
/** Only for `npx auth generate`; the server builds its own in the SecureCore plugin */
export const auth = createAuth(
	connect(config.db),
	config.server,
	async () => true,
);
