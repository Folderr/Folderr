// src/backend/security/auth-hooks.ts
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import type { Auth } from "./better-auth";

type FolderrUser = Auth["$Infer"]["Session"]["user"];

/** A user's sessions wait until an admin approves them (signups mode 1) */
export const databaseHooks: BetterAuthOptions["databaseHooks"] = {
	session: {
		create: {
			async before(session, ctx) {
				// No endpoint context means we can't look the user up: refuse rather than guess
				if (!ctx) return false;

				const user = (await ctx.context.internalAdapter.findUserById(
					session.userId,
				)) as FolderrUser | undefined;
				if (user?.approved === false) {
					throw new APIError("FORBIDDEN", {
						message:
							"Your account is waiting for an admin's approval",
					});
				}
			},
		},
	},
};
