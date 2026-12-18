import type { BetterAuthClientPlugin } from "better-auth";
import type { softUserDeletion } from "./index.js";

export const softUserDeletionClient = () => {
	return {
		id: "soft-user-deletion",
		$InferServerPlugin: {} as ReturnType<typeof softUserDeletion>,
		pathMethods: {
			"/soft-delete-user": "POST",
		},
	} satisfies BetterAuthClientPlugin;
};
