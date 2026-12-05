import {
	BASE_ERROR_CODES,
	type BetterAuthPlugin,
	defineErrorCodes,
} from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	createAuthMiddleware,
	freshSessionMiddleware,
	sensitiveSessionMiddleware,
	sessionMiddleware,
} from "better-auth/api";
import { ADMIN_ERROR_CODES } from "better-auth/client/plugins";
import { string, z } from "zod";
import type { DeletionType } from "../../Structures/Utilities/account-deletion";
import type { AuthUser } from "../better-auth";
import { canDeleteRole, type rolesStrings } from "../roles";

export const DELETION_ERROR_CODES = defineErrorCodes({
	ACCOUNT_ALREADY_DELETING: "This account is already being deleted!",
	CANNOT_DELETE_SUPERUSER: "A superuser account cannot be deleted!",
	CANNOT_DELETE_ADMIN: "You may not delete an admin or superuser account!",
	ENDPOINTS_REPLACED:
		'These endpoints have been replaced by "POST /admin/delete-account"',
});

export const accountDeletion = (onAccountDeletion: DeletionType) => {
	const endpointsDisallowModification = [
		"/admin/set-role",
		"/admin/update-user",
		"/admin/unban-user",
	];
	const endpointsDisallowed = ["/admin/remove-user"];
	const endpointsToMatch = [
		...endpointsDisallowModification,
		...endpointsDisallowed,
	];

	return {
		id: "folderr-account-deletion",
		$ERROR_CODES: DELETION_ERROR_CODES,
		endpoints: {
			deleteAccount: createAuthEndpoint(
				"/delete-account",
				{
					method: "POST",
					use: [sensitiveSessionMiddleware, freshSessionMiddleware],
				},
				async (ctx) => {
					const session = ctx.context.session;
					if (session.user.role === "superuser") {
						throw APIError.from(
							"FORBIDDEN",
							DELETION_ERROR_CODES.CANNOT_DELETE_SUPERUSER,
						);
					}
					if (session.user.deletionRequestedAt) {
						await onAccountDeletion(
							session.user.id,
							session.user.name,
						);
						throw new APIError(
							"CONFLICT",
							DELETION_ERROR_CODES.ACCOUNT_ALREADY_DELETING,
						);
					}

					await ctx.context.internalAdapter.updateUser(
						session.user.id,
						{
							deletionRequestedAt: new Date(),
							banned: true,
							banReason: "The account is deleted",
						},
					);

					const success = await onAccountDeletion(
						session.user.id,
						session.user.name,
					);
					if (!success) {
						// Reverse the update, a user can't ban themself
						await ctx.context.internalAdapter.updateUser(
							session.user.id,
							{
								deletionRequestedAt: null,
								banned: false,
								banReason: null,
							},
						);
						throw APIError.from(
							"INTERNAL_SERVER_ERROR",
							BASE_ERROR_CODES.FAILED_TO_DELETE_USER,
						);
					}
					await ctx.context.internalAdapter.deleteUserSessions(
						session.user.id,
					);
					return ctx.json({
						message:
							"Account deletion success, deleting files now.",
					});
				},
			),
			deleteAccountByAdmin: createAuthEndpoint(
				"/admin/delete-account",
				{
					method: "POST",
					use: [sessionMiddleware, freshSessionMiddleware],
					body: z.strictObject({
						userId: string().nonoptional(),
						reason: string().nonoptional(),
					}),
				},
				async (ctx) => {
					const session = ctx.context.session;
					if (!canDeleteRole(session.user.role)) {
						throw new APIError("FORBIDDEN", {
							message: "Authorization required",
						});
					}
					const { userId, reason } = ctx.body;
					if (userId === session.user.id) {
						throw APIError.from(
							"FORBIDDEN",
							ADMIN_ERROR_CODES.YOU_CANNOT_REMOVE_YOURSELF,
						);
					}
					const target =
						await ctx.context.internalAdapter.findUserById(userId);
					if (!target) {
						throw APIError.from(
							"NOT_FOUND",
							BASE_ERROR_CODES.USER_NOT_FOUND,
						);
					}
					const user = target as unknown as AuthUser;
					if (user.deletionRequestedAt) {
						await onAccountDeletion(user.id, user.name);
						throw new APIError(
							"CONFLICT",
							DELETION_ERROR_CODES.ACCOUNT_ALREADY_DELETING,
						);
					}

					if (
						!canDeleteRole(
							user.role as rolesStrings | undefined,
							session.user.role,
						)
					) {
						throw APIError.from(
							"FORBIDDEN",
							DELETION_ERROR_CODES.CANNOT_DELETE_ADMIN,
						);
					}

					await ctx.context.internalAdapter.updateUser(user.id, {
						deletionRequestedAt: new Date(),
						banned: true,
						banReason: reason,
					});
					const success = await onAccountDeletion(user.id, user.name);
					if (!success) {
						await ctx.context.internalAdapter.updateUser(user.id, {
							deletionRequestedAt: null,
							banned: user.banned,
							banReason: user.banReason,
						});
						throw APIError.from(
							"INTERNAL_SERVER_ERROR",
							BASE_ERROR_CODES.FAILED_TO_DELETE_USER,
						);
					}
					await ctx.context.internalAdapter.deleteUserSessions(
						user.id,
					);

					return ctx.json({
						message:
							"Account deletion success, deleting files now.",
					});
				},
			),
		},
		schema: {
			user: {
				fields: {
					deletionRequestedAt: {
						type: "date",
						required: false,
						input: false,
						index: true,
					},
				},
			},
		},
		hooks: {
			before: [
				{
					matcher: (context) => {
						if (context.path) {
							return endpointsToMatch.includes(context.path);
						}
						return false;
					},
					handler: createAuthMiddleware(async (ctx) => {
						if (endpointsDisallowModification.includes(ctx.path)) {
							if (!ctx.body?.userId) {
								// replace with Zod
								throw APIError.from(
									"BAD_REQUEST",
									BASE_ERROR_CODES.MISSING_FIELD,
								);
							}
							const user =
								await ctx.context.internalAdapter.findUserById(
									ctx.body.userId,
								);
							if (!user) {
								throw APIError.from(
									"NOT_FOUND",
									BASE_ERROR_CODES.USER_NOT_FOUND,
								);
							}
							const foundUser = user as AuthUser;
							if (foundUser.deletionRequestedAt) {
								throw APIError.from(
									"LOCKED",
									DELETION_ERROR_CODES.ACCOUNT_ALREADY_DELETING,
								);
							}
							return;
						}
						throw APIError.from(
							"GONE",
							DELETION_ERROR_CODES.ENDPOINTS_REPLACED,
						);
					}),
				},
			],
		},
	} satisfies BetterAuthPlugin;
};
