import {
	BASE_ERROR_CODES,
	type BetterAuthPlugin,
	defineErrorCodes,
} from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	freshSessionMiddleware,
	sensitiveSessionMiddleware,
} from "better-auth/api";
import { ADMIN_ERROR_CODES } from "better-auth/client/plugins";
import type { UserWithRole } from "better-auth/plugins";
import type { Role, Statements } from "better-auth/plugins/access";
import { z } from "zod";

const ADMIN_APPROVAL_ERROR_CODES = defineErrorCodes({
	APPROVAL_NEEDED: "Your account needs to be approved by an admin",
	USER_ALREADY_APPROVED: "The account has already been approved",
	USER_CANNOT_BE_DENIED: "The account cannot be denied!",
});

export const necessaryStatements = {
	user: ["approve"],
} as const;

type ApprovalRole = Role<Statements, typeof necessaryStatements>;
type ApprovalRoles = Record<string, ApprovalRole>;

function checkCanApprove(
	role: string | null | undefined,
	roles: ApprovalRoles,
	adminRoles: string[],
) {
	const userRoles = role?.split(",") ?? [];
	if (!isAdminRole(role, adminRoles)) return false;

	return userRoles.some((r) => {
		return roles[r]?.authorize({ user: ["approve"] }).success;
	});
}

function isAdminRole(role: string | null | undefined, adminRoles: string[]) {
	return role?.split(",").some((r) => adminRoles.includes(r));
}

type UserWithApprovalRoles = {
	approvedAt?: Date;
	approvalInitiallyRequired: boolean | null;
	approvedBy?: string;
} & UserWithRole;

export const adminApproval = (options: {
	roles: ApprovalRoles;
	adminRoles: string[];
	enabled: boolean;
}) => {
	const roles = options.roles;

	return {
		id: "admin-approval",
		$ERROR_CODES: ADMIN_APPROVAL_ERROR_CODES,
		init(context) {
			return {
				options: {
					databaseHooks: {
						session: {
							create: {
								async before(session, ctx) {
									const adapter =
										ctx?.context.internalAdapter ??
										context.internalAdapter;
									const user = (await adapter.findUserById(
										session.userId,
									)) as UserWithApprovalRoles | null;
									const isAdmin =
										user?.role &&
										isAdminRole(
											user.role,
											options.adminRoles,
										);
									const approvalNeeded =
										user?.approvalInitiallyRequired;
									if (
										!user?.approvedAt &&
										approvalNeeded &&
										!isAdmin
									) {
										// Case needing handling: Does the user need to be approved by an admin?
										throw APIError.from(
											"UNAUTHORIZED",
											ADMIN_APPROVAL_ERROR_CODES.APPROVAL_NEEDED,
										);
									}
								},
							},
						},
					},
				},
			};
		},
		schema: {
			user: {
				fields: {
					approvedAt: {
						type: "date",
						required: false,
						input: false,
						index: true,
					},
					approvedBy: {
						type: "string",
						references: {
							model: "user",
							field: "id",
							onDelete: "set null",
						},
						input: false,
						required: false,
					},
					approvalInitiallyRequired: {
						type: "boolean",
						input: false,
						required: false,
						defaultValue: () => options.enabled,
					},
				},
			},
		},
		endpoints: {
			approveAccount: createAuthEndpoint(
				"/admin/approve-account",
				{
					method: "POST",
					use: [sensitiveSessionMiddleware, freshSessionMiddleware],
					body: z.strictObject({
						userId: z.string(),
					}),
				},
				async (ctx) => {
					const user = ctx.context.session.user;
					const canUpdate = checkCanApprove(
						user.role,
						roles,
						options.adminRoles,
					);
					if (!canUpdate)
						throw APIError.from(
							"FORBIDDEN",
							ADMIN_ERROR_CODES.YOU_ARE_NOT_ALLOWED_TO_UPDATE_USERS,
						);

					const lookedUpUser =
						(await ctx.context.internalAdapter.findUserById(
							ctx.body.userId,
						)) as UserWithApprovalRoles | null;
					if (!lookedUpUser)
						throw APIError.from(
							"NOT_FOUND",
							BASE_ERROR_CODES.USER_NOT_FOUND,
						);
					if (lookedUpUser.approvedAt)
						throw APIError.from(
							"CONFLICT",
							ADMIN_APPROVAL_ERROR_CODES.USER_ALREADY_APPROVED,
						);

					const savedUser =
						await ctx.context.internalAdapter.updateUser(
							ctx.body.userId,
							{
								approvedAt: new Date(),
								approvedBy: user.id,
							},
						);

					ctx.context.logger.success(
						`User ${savedUser.name} (${savedUser.id}) approved by ${user.name} (${user.id})`,
					);

					return ctx.json({
						message: `User has been approved`,
					});
				},
			),
			denyAccount: createAuthEndpoint(
				"/admin/deny-account",
				{
					method: "POST",
					use: [sensitiveSessionMiddleware, freshSessionMiddleware],
					body: z.strictObject({
						userId: z.string(),
					}),
				},
				async (ctx) => {
					const user = ctx.context.session.user;
					const canUpdate = checkCanApprove(
						user.role,
						roles,
						options.adminRoles,
					);
					if (!canUpdate)
						throw APIError.from(
							"FORBIDDEN",
							ADMIN_ERROR_CODES.YOU_ARE_NOT_ALLOWED_TO_UPDATE_USERS,
						);

					const savedUser =
						(await ctx.context.internalAdapter.findUserById(
							ctx.body.userId,
						)) as UserWithApprovalRoles | null;
					if (!savedUser) {
						throw APIError.from(
							"NOT_FOUND",
							BASE_ERROR_CODES.USER_NOT_FOUND,
						);
					}
					if (savedUser.approvedAt)
						throw APIError.from(
							"CONFLICT",
							ADMIN_APPROVAL_ERROR_CODES.USER_ALREADY_APPROVED,
						);
					else if (!savedUser.approvalInitiallyRequired)
						throw APIError.from(
							"FORBIDDEN",
							ADMIN_APPROVAL_ERROR_CODES.USER_CANNOT_BE_DENIED,
						);
					await ctx.context.internalAdapter.deleteUser(
						ctx.body.userId,
					);

					ctx.context.logger.success(
						`User ${savedUser.name} (${savedUser.id}) denied by ${user.name} (${user.id})`,
					);

					return ctx.json({
						message: `User has been denied`,
					});
				},
			),
		},
	} satisfies BetterAuthPlugin;
};
