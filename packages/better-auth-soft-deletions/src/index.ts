import { BetterAuthError, type BetterAuthPlugin } from "better-auth";
import { APIError } from "better-auth/api";
import { mergeSchema } from "better-auth/db";
import { isEmailBanned, resolveBannedEmailConfig } from "./banned-emails.js";
import {
	softBanUser as banUserByAdminEndpoint,
	softDeleteUser as deleteSelf,
	softRemoveUser as deleteUserByAdminEndpoint,
	finishUserDeletion as finishUserDeletionEndpoint,
} from "./endpoints.js";
import { DELETION_ERROR_CODES } from "./errors.js";
import { createHooks } from "./hooks.js";
import schema from "./schema.js";
import type { SoftDeletionOptions } from "./types.js";

export type { BannedEmailOptions } from "./banned-emails.js";
export { DELETION_ERROR_CODES } from "./errors.js";
export type {
	CanDeleteRole,
	CanDeleteSelf,
	OnScrubUser,
	OnUserDeletion,
	SoftDeletionOptions,
	UserWithDeletion,
} from "./types.js";

declare module "@better-auth/core" {
	interface BetterAuthPluginRegistry<AuthOptions, Options> {
		"soft-user-deletion": {
			creator: typeof softUserDeletion;
		};
	}
}

export const softUserDeletion = <O extends SoftDeletionOptions>(options: O) => {
	if (
		!options?.onUserDeletion ||
		!options?.canDeleteRole ||
		!options?.canDeleteSelf
	) {
		throw new BetterAuthError(
			"Must supply the following required options: onUserDeletion, canDeleteSelf, canDeleteRole",
		);
	}
	// Only `scrubUser: { enabled: false }` turns scrubbing off; `true` and leaving it out both scrub
	const scrubUser = options.scrubUser?.enabled !== false;
	const scrubImmediately =
		scrubUser && options.scrubUser?.state !== "deferred";
	const bannedEmails = resolveBannedEmailConfig(options.bannedEmails);
	const onScrubUser = options.scrubUser?.onScrubUser;
	const disableBetterAuthBans = options.disableAdminBans ?? false;
	const softDeleteUser = deleteSelf({
		canDeleteSelf: options.canDeleteSelf,
		onUserDeletion: options.onUserDeletion,
		deletionMessage: options.deletionMessage,
		scrubUser: scrubImmediately,
		bannedEmails,
		onScrubUser,
	});
	const softRemoveUser = deleteUserByAdminEndpoint({
		canDeleteRole: options.canDeleteRole,
		onUserDeletion: options.onUserDeletion,
		deletionMessage: options.deletionMessage,
		scrubUser: scrubImmediately,
		bannedEmails,
		onScrubUser,
	});
	const softBanUser = banUserByAdminEndpoint({
		canDeleteRole: options.canDeleteRole,
		onUserDeletion: options.onUserDeletion,
		bannedMessage: options.bannedMessage,
		scrubUser: scrubImmediately,
		bannedEmails,
		onScrubUser,
	});
	const finishUserDeletion = finishUserDeletionEndpoint({
		scrubUser,
		bannedEmails,
		onScrubUser,
	});
	return {
		id: "soft-user-deletion",
		$ERROR_CODES: DELETION_ERROR_CODES,
		init(authContext) {
			// Refuses permanently banned emails wherever a user is created or an email changes:
			// sign-up, OAuth, admin-created users, invites, email changes. A 403 is what sign-up
			// turns into its generic "already exists" answer when it hides which emails exist
			const refuseBanned = async (email: unknown) => {
				if (typeof email !== "string") return;
				if (
					await isEmailBanned(
						authContext.adapter,
						bannedEmails,
						authContext.secret,
						email,
					)
				) {
					throw APIError.from(
						"FORBIDDEN",
						DELETION_ERROR_CODES.EMAIL_BANNED,
					);
				}
			};
			return {
				options: {
					databaseHooks: {
						user: {
							create: {
								before: async (user) => {
									await refuseBanned(user.email);
								},
							},
							update: {
								before: async (data) => {
									await refuseBanned(data.email);
								},
							},
						},
					},
				},
			};
		},
		hooks: createHooks(options.canDeleteRole, disableBetterAuthBans),
		endpoints: {
			softDeleteUser,
			softRemoveUser,
			softBanUser,
			scrubUser: finishUserDeletion,
		},
		schema: mergeSchema(schema, options.schema),
		options,
	} satisfies BetterAuthPlugin;
};
