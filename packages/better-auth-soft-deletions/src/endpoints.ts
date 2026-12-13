import { runWithTransaction } from "@better-auth/core/context";
import { BASE_ERROR_CODES, type InternalAdapter } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	freshSessionMiddleware,
	sensitiveSessionMiddleware,
} from "better-auth/api";
import { z } from "zod";
import { type BannedEmailConfig, banEmail } from "./banned-emails.js";
import { DELETION_ERROR_CODES } from "./errors.js";
import type {
	CanDeleteRole,
	CanDeleteSelf,
	OnScrubUser,
	OnUserDeletion,
	UserWithDeletion,
} from "./types.js";
import { scrubUser } from "./utils.js";

type ErrorLogger = { error: (message: string, ...args: unknown[]) => void };

/** The parts of Better Auth's context these helpers use; an endpoint's `ctx.context` fits. */
type AuthParts = {
	adapter: Parameters<typeof runWithTransaction>[0];
	internalAdapter: InternalAdapter;
	logger: ErrorLogger;
	secret: string;
};

/**
 * Runs the app's deletion callback. A thrown error counts as a failed deletion (false), so the
 * caller rolls the user back instead of leaving it banned and marked as deleting.
 */
async function runDeletion(
	logger: ErrorLogger,
	onUserDeletion: OnUserDeletion,
	id: string,
	username?: string,
): Promise<boolean> {
	try {
		return await onUserDeletion(id, username);
	} catch (error: unknown) {
		logger.error(`User deletion callback failed for user id ${id}`, error);
		return false;
	}
}

/**
 * Scrubs the user's Better Auth data in one transaction, then runs the app's `onScrubUser` once it
 * has committed. The hook runs outside the transaction because it uses the app's own queries:
 * on single-connection SQLite, waiting on another connection while the transaction holds it hangs.
 *
 * For a banned user, the email's hash goes on the banned list in the same transaction as the
 * scrub that removes the email, so the address is never left both unstored and unblocked.
 *
 * Rolls back only when the adapter has real transactions (Drizzle: `transaction: true`); without
 * them the writes apply one by one.
 *
 * Runs after the deletion has already succeeded, so it never throws: a failure is logged and the
 * request still reports the deletion. Returns whether everything finished.
 * - If the scrub fails, the user stays banned and marked as deleting (`deletionRequestedAt`
 *   set, no `deletedAt`), which is how a later retry can find it.
 * - If only `onScrubUser` fails (or returns false), the user is scrubbed and marked deleted,
 *   but the app's own data for it still needs cleaning up.
 */
async function scrubAndNotify(
	context: AuthParts,
	user: UserWithDeletion,
	banned: boolean,
	bannedEmails: BannedEmailConfig,
	onScrubUser: OnScrubUser | undefined,
): Promise<boolean> {
	try {
		await runWithTransaction(context.adapter, async () => {
			if (banned) {
				await banEmail(
					context.adapter,
					bannedEmails,
					context.secret,
					user.email,
					user.banReason,
				);
			}
			await scrubUser(context.internalAdapter, user, banned);
		});
	} catch (error: unknown) {
		context.logger.error(
			`Scrubbing failed for deleted user id ${user.id}; it stays marked as deleting until scrubbed`,
			error,
		);
		return false;
	}

	if (typeof onScrubUser !== "function") return true;
	try {
		if (await onScrubUser(user.id)) return true;
		context.logger.error(
			`onScrubUser returned false for scrubbed user id ${user.id}`,
		);
	} catch (error: unknown) {
		context.logger.error(
			`onScrubUser failed for scrubbed user id ${user.id}`,
			error,
		);
	}
	return false;
}

/**
 * Finds the user an admin wants to delete or ban, and checks they're allowed to: the actor may
 * delete users, isn't acting on themself, and outranks the target. A target that is already
 * being deleted, or was deleted, is refused.
 */
async function findAdminTarget(
	internalAdapter: InternalAdapter,
	canDeleteRole: CanDeleteRole,
	actor: UserWithDeletion,
	userId: string,
): Promise<UserWithDeletion> {
	if (!canDeleteRole({ actorRole: actor.role })) {
		throw APIError.from(
			"FORBIDDEN",
			DELETION_ERROR_CODES.YOU_ARE_NOT_ALLOWED_TO_DELETE_USERS,
		);
	}
	if (userId === actor.id) {
		throw APIError.from(
			"FORBIDDEN",
			DELETION_ERROR_CODES.YOU_CANNOT_REMOVE_YOURSELF,
		);
	}

	const target = (await internalAdapter.findUserById(
		userId,
	)) as UserWithDeletion | null;
	if (!target) {
		throw APIError.from("NOT_FOUND", BASE_ERROR_CODES.USER_NOT_FOUND);
	}
	if (target.deletedAt) {
		throw APIError.from("GONE", DELETION_ERROR_CODES.USER_DELETED);
	}
	if (target.deletionRequestedAt) {
		throw APIError.from(
			"CONFLICT",
			DELETION_ERROR_CODES.USER_ALREADY_DELETING,
		);
	}
	if (!canDeleteRole({ actorRole: actor.role, targetRole: target.role })) {
		throw APIError.from(
			"FORBIDDEN",
			DELETION_ERROR_CODES.CANNOT_DELETE_USER,
		);
	}
	return target;
}

/**
 * Marks `target` as deleting and bans it permanently, runs the app's deletion callback, then signs
 * the target out everywhere. If the callback fails, the target's previous ban is put back and this
 * throws. Returns the marked user, ready to scrub.
 */
async function softDeleteTarget(
	context: AuthParts,
	onUserDeletion: OnUserDeletion,
	target: UserWithDeletion,
	banReason: string,
): Promise<UserWithDeletion> {
	const marked = (await context.internalAdapter.updateUser(target.id, {
		deletionRequestedAt: new Date(),
		banned: true,
		banReason,
		banExpires: null,
	})) as UserWithDeletion;

	const success = await runDeletion(
		context.logger,
		onUserDeletion,
		target.id,
		target.username ?? target.name,
	);
	if (!success) {
		await context.internalAdapter.updateUser(target.id, {
			deletionRequestedAt: null,
			banned: target.banned,
			banReason: target.banReason,
			banExpires: target.banExpires ?? null,
		});
		throw APIError.from(
			"INTERNAL_SERVER_ERROR",
			BASE_ERROR_CODES.FAILED_TO_DELETE_USER,
		);
	}

	await context.internalAdapter.deleteUserSessions(target.id);
	return marked;
}

export const softDeleteUser = ({
	canDeleteSelf: roleCanDeleteSelf,
	onUserDeletion,
	deletionMessage = "User deletion success",
	scrubUser: doScrubUser,
	bannedEmails,
	onScrubUser,
}: {
	canDeleteSelf: CanDeleteSelf;
	onUserDeletion: OnUserDeletion;
	deletionMessage?: string;
	scrubUser: boolean;
	bannedEmails: BannedEmailConfig;
	onScrubUser?: OnScrubUser;
}) =>
	createAuthEndpoint(
		"/soft-delete-user",
		{
			method: "POST",
			use: [sensitiveSessionMiddleware, freshSessionMiddleware],
		},
		async (ctx) => {
			const sessionuser = ctx.context.session.user as UserWithDeletion;
			const user = (await ctx.context.internalAdapter.findUserById(
				sessionuser.id,
			)) as UserWithDeletion;
			if (!roleCanDeleteSelf(user.role)) {
				throw APIError.from(
					"FORBIDDEN",
					DELETION_ERROR_CODES.CANNOT_DELETE_SELF,
				);
			}

			if (user.deletionRequestedAt) {
				throw APIError.from(
					"CONFLICT",
					DELETION_ERROR_CODES.USER_ALREADY_DELETING,
				);
			}

			await ctx.context.internalAdapter.updateUser(user.id, {
				// Needs admin plugin
				deletionRequestedAt: new Date(),
				banned: true,
				banReason: "The user is deleted",
				banExpires: null,
			});

			const success = await runDeletion(
				ctx.context.logger,
				onUserDeletion,
				user.id,
				user.username ?? user.name,
			);

			if (!success) {
				await ctx.context.internalAdapter.updateUser(user.id, {
					deletionRequestedAt: null,
					banned: false,
					banReason: null,
				});
				throw APIError.from(
					"INTERNAL_SERVER_ERROR",
					BASE_ERROR_CODES.FAILED_TO_DELETE_USER,
				);
			}

			await ctx.context.internalAdapter.deleteUserSessions(user.id);
			if (doScrubUser) {
				await scrubAndNotify(
					ctx.context,
					user,
					false,
					bannedEmails,
					onScrubUser,
				);
			}

			ctx.context.logger.success(
				`User deletion success for ${user.name}, user id ${user.id}`,
			);

			return ctx.json({
				message: deletionMessage,
			});
		},
	);

export const softRemoveUser = ({
	canDeleteRole,
	onUserDeletion,
	deletionMessage = "User deletion success",
	scrubUser: doScrubUser,
	onScrubUser,
	bannedEmails,
}: {
	canDeleteRole: CanDeleteRole;
	onUserDeletion: OnUserDeletion;
	deletionMessage?: string;
	scrubUser: boolean;
	bannedEmails: BannedEmailConfig;
	onScrubUser?: OnScrubUser;
}) =>
	createAuthEndpoint(
		"/admin/soft-remove-user",
		{
			method: "POST",
			use: [sensitiveSessionMiddleware, freshSessionMiddleware],
			body: z.strictObject({
				userId: z.string().nonempty(),
				reason: z.string().nonempty(),
			}),
		},
		async (ctx) => {
			const user = ctx.context.session.user as UserWithDeletion;
			const target = await findAdminTarget(
				ctx.context.internalAdapter,
				canDeleteRole,
				user,
				ctx.body.userId,
			);

			const marked = await softDeleteTarget(
				ctx.context,
				onUserDeletion,
				target,
				ctx.body.reason,
			);
			if (doScrubUser) {
				await scrubAndNotify(
					ctx.context,
					marked,
					false,
					bannedEmails,
					onScrubUser,
				);
			}

			ctx.context.logger.success(
				`User deletion success for ${target.name} with id ${target.id}. Request issued by ${user.name}, id ${user.id}`,
			);

			return ctx.json({
				message: deletionMessage,
			});
		},
	);

/**
 * Bans a user. With `banExpiresIn` (seconds) it's a timeout: the user is banned until then
 * and signed out, and nothing is deleted. Without it the ban is permanent: the user is deleted
 * like `/admin/soft-remove-user`, and scrubbed as a banned user.
 */
export const softBanUser = ({
	canDeleteRole,
	onUserDeletion,
	bannedMessage = "The user has been banned",
	scrubUser: doScrubUser,
	onScrubUser,
	bannedEmails,
}: {
	canDeleteRole: CanDeleteRole;
	onUserDeletion: OnUserDeletion;
	bannedMessage?: string;
	scrubUser: boolean;
	bannedEmails: BannedEmailConfig;
	onScrubUser?: OnScrubUser;
}) =>
	createAuthEndpoint(
		"/admin/soft-ban-user",
		{
			method: "POST",
			use: [sensitiveSessionMiddleware, freshSessionMiddleware],
			body: z.strictObject({
				userId: z.string().nonempty(),
				reason: z.string().nonempty(),
				banExpiresIn: z.int().positive().optional(),
			}),
		},
		async (ctx) => {
			const user = ctx.context.session.user as UserWithDeletion;
			const target = await findAdminTarget(
				ctx.context.internalAdapter,
				canDeleteRole,
				user,
				ctx.body.userId,
			);
			const { reason, banExpiresIn } = ctx.body;

			// A permanent ban can't be replaced; a timeout can still be made permanent
			if (target.banned && !target.banExpires) {
				throw APIError.from(
					"CONFLICT",
					DELETION_ERROR_CODES.USER_ALREADY_BANNED,
				);
			}

			if (banExpiresIn) {
				// A timeout: no deletion marker, no deletion callback, no scrub
				await ctx.context.internalAdapter.updateUser(target.id, {
					banned: true,
					banReason: reason,
					banExpires: new Date(Date.now() + banExpiresIn * 1000),
				});
				await ctx.context.internalAdapter.deleteUserSessions(target.id);
				ctx.context.logger.success(
					`Timed ban for ${target.name} with id ${target.id} until ${banExpiresIn}s from now. Issued by ${user.name}, id ${user.id}`,
				);
				return ctx.json({ message: bannedMessage });
			}

			const marked = await softDeleteTarget(
				ctx.context,
				onUserDeletion,
				target,
				reason,
			);
			// Block the email now, so it's blocked even with scrubbing off or deferred. A failure is
			// logged, not thrown: the ban already went through, and the scrub tries again in its
			// transaction before it removes the email
			try {
				await banEmail(
					ctx.context.adapter,
					bannedEmails,
					ctx.context.secret,
					target.email,
					reason,
				);
			} catch (error: unknown) {
				ctx.context.logger.error(
					`Couldn't add the banned email for user id ${target.id} to the list`,
					error,
				);
			}
			if (doScrubUser) {
				await scrubAndNotify(
					ctx.context,
					marked,
					true,
					bannedEmails,
					onScrubUser,
				);
			}

			ctx.context.logger.success(
				`Permanent ban and deletion for ${target.name} with id ${target.id}. Issued by ${user.name}, id ${user.id}`,
			);

			return ctx.json({ message: bannedMessage });
		},
	);

/**
 * Server only: `auth.api.finishUserDeletion({ body: { userId } })`. Never on the HTTP router.
 *
 * Retries the scrub for a user whose deletion went through but whose scrub failed
 * (`deletionRequestedAt` set, no `deletedAt`). For a user already scrubbed it only reruns
 * `onScrubUser`, so the app's own cleanup can be retried too; keep that hook safe to run twice.
 * Pass `banned: true` for a user removed by a permanent ban, so it's scrubbed as banned and its
 * email is on the banned list before the scrub removes it.
 *
 * Refused when the plugin has `scrubUser: false`. Answers `{ success }`: false means it failed again and was logged, and can be retried later.
 */
export const finishUserDeletion = ({
	scrubUser: doScrubUser,
	bannedEmails,
	onScrubUser,
}: {
	scrubUser: boolean;
	bannedEmails: BannedEmailConfig;
	onScrubUser?: OnScrubUser;
}) =>
	createAuthEndpoint.serverOnly(
		{
			method: "POST",
			body: z.strictObject({
				userId: z.string().nonempty(),
				banned: z.boolean().optional(),
			}),
		},
		async (ctx) => {
			// Registered either way so `auth.api`'s type doesn't depend on an option
			if (!doScrubUser) {
				throw APIError.from(
					"BAD_REQUEST",
					DELETION_ERROR_CODES.SCRUBBING_DISABLED,
				);
			}
			const user = (await ctx.context.internalAdapter.findUserById(
				ctx.body.userId,
			)) as UserWithDeletion | null;
			if (!user) {
				throw APIError.from(
					"NOT_FOUND",
					BASE_ERROR_CODES.USER_NOT_FOUND,
				);
			}

			if (user.deletedAt) {
				if (typeof onScrubUser !== "function")
					return ctx.json({ success: true });
				try {
					return ctx.json({ success: await onScrubUser(user.id) });
				} catch (error: unknown) {
					ctx.context.logger.error(
						`onScrubUser failed again for scrubbed user id ${user.id}`,
						error,
					);
					return ctx.json({ success: false });
				}
			}

			if (!user.deletionRequestedAt) {
				throw APIError.from(
					"CONFLICT",
					DELETION_ERROR_CODES.USER_NOT_DELETING,
				);
			}

			const success = await scrubAndNotify(
				ctx.context,
				user,
				ctx.body.banned ?? false,
				bannedEmails,
				onScrubUser,
			);
			return ctx.json({ success });
		},
	);
