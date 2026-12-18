import { apiKey } from "@better-auth/api-key";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { softUserDeletion } from "@folderr-dev/better-auth-soft-deletions";
import {
	APIError,
	createAuthMiddleware,
	getSessionFromCtx,
	isAPIError,
} from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { admin, username } from "better-auth/plugins";
import type { Config } from "../handlers/config-handler";
import type { Connection } from "../Structures/Database/connection";
import * as authSchema from "../Structures/Database/Schemas/SQLite/auth";
import type Emailer from "../Structures/emailer.js";
import type { DeletionType } from "../Structures/Utilities/account-deletion";
import RegExpList from "../Structures/Utilities/reg-exps";
import {
	hashPass,
	PASSWORDS,
	passwordChecks,
	verifyPassword,
} from "./passwords";
import { adminApproval } from "./plugins/adminApproval";
import {
	ac,
	adminRoles,
	canDeleteRole,
	roles,
	type rolesStrings,
} from "./roles.js";

const SETS_PASSWORD = [
	"/sign-up/email",
	"/change-password",
	"/reset-password",
	"/admin/create-user",
	"/admin/set-user-password",
];

const MAX_API_KEYS = 10;

type SignUpResponse = {
	token: string | null;
	user?: Record<string, unknown> & { username?: string | null };
};

export function createAuth(
	conn: Connection,
	config: Config["server"],
	onAccountDeletion: DeletionType,
	emailer?: Emailer,
) {
	const secretConfig =
		typeof config.authSecret === "string"
			? { secret: config.authSecret }
			: { secrets: config.authSecret };

	const adapter = drizzleAdapter(conn.db, {
		provider: conn.engine,
		schema: authSchema,
		usePlural: true,
		transaction: true,
	});
	const regexs = new RegExpList();
	return betterAuth({
		...secretConfig,
		appName: "Folderr",
		baseURL: config.url,
		database: adapter,
		rateLimit: {
			enabled: true,
		},
		emailVerification: {
			sendVerificationEmail:
				emailer !== undefined
					? async ({ user, url }) =>
							void emailer?.verifyEmail(
								user.email,
								url,
								user.name,
								config.url,
							)
					: undefined,
			sendOnSignUp: true,
		},
		user: {
			changeEmail: {
				enabled: true,
				updateEmailWithoutVerification: config.signups !== 2,
			},
		},
		emailAndPassword: {
			enabled: true,
			minPasswordLength: PASSWORDS.MINIMUM_LENGTH,
			maxPasswordLength: PASSWORDS.MAX_LENGTH,
			requireEmailVerification: config.signups === 2, // Signup mode 2 indicates a user must verify their email
			autoSignIn: config.signups !== 1,
			revokeSessionsOnPasswordReset: true,
			sendResetPassword:
				emailer !== undefined
					? async ({ user, url }) => {
							void emailer.forgotPasswordEmail(
								user.email,
								url,
								user.name,
								config.url,
							);
						}
					: undefined,
			password: {
				hash: hashPass,
				verify: verifyPassword,
			},
			customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
				...coreFields,
				username: null,
				role: "user",
				banned: false,
				banReason: null,
				banExpires: null,
				...additionalFields,
				deletionRequestedAt: null,
				id,
			}),
		},
		plugins: [
			username({
				usernameValidator: (username) => {
					return regexs.username.test(username);
				},
				validationOrder: { username: "post-normalization" },
			}),
			admin({
				ac,
				roles,
				adminRoles: ["admin", "superuser"],
				bannedUserMessage: (user) => {
					const base = user.deletionRequestedAt
						? "Your account is being deleted"
						: `You have been banned from the Folderr instance ${config.url} with the following reason:\n${user.banReason}`;
					return `${base}. Please contact support if you believe this is an error.`;
				},
			}),
			apiKey({
				enableSessionForAPIKeys: true,
				rateLimit: {
					enabled: true,
					maxRequests: 100,
					timeWindow: 1000 * 60 * 15, // 15 minutes
				},
			}),
			adminApproval({
				roles,
				adminRoles,
				enabled: config.signups === 1,
			}),
			softUserDeletion({
				onUserDeletion: async (id, username) => {
					return onAccountDeletion(
						id,
						username ?? "No username provided",
					);
				},
				canDeleteSelf: (role) => {
					return role !== "superuser";
				},
				canDeleteRole: ({ actorRole, targetRole }) => {
					if (!targetRole) {
						return canDeleteRole(
							actorRole as unknown as rolesStrings,
						);
					}

					return canDeleteRole(
						targetRole as unknown as rolesStrings,
						actorRole as unknown as rolesStrings,
					);
				},
				deletionMessage: "User deletion success, deleting files",
				disableAdminBans: true,
				scrubUser: {
					enabled: true,
					state: "deferred",
				},
			}),
		],
		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (
					ctx.path === "/admin/set-role" ||
					ctx.path === "/admin/update-user"
				) {
					const requested =
						ctx.path === "/admin/set-role"
							? ctx.body?.role
							: ctx.body?.data?.role;
					const session = await getSessionFromCtx(ctx);
					if (requested && session) {
						const target =
							(await ctx.context.internalAdapter.findUserById(
								ctx.body.userId,
							)) as AuthUser | undefined;

						const isSuperuser = (target?.role ?? "")
							.split(",")
							.includes("superuser");
						const willBeSuper = Array.isArray(requested)
							? requested.includes("superuser")
							: requested === "superuser";
						if (isSuperuser !== willBeSuper) {
							throw new APIError("FORBIDDEN", {
								code: "CANNOT_MODIFY_SUPERUSER_ROLE",
								message:
									"The superuser role can never be granted or removed from a user",
							});
						}
					}
				}

				if (SETS_PASSWORD.includes(ctx.path)) {
					const pass = ctx.body?.newPassword ?? ctx.body?.password;
					if (typeof pass === "string") passwordChecks(pass);
				}

				if (
					ctx.path === "/sign-up/email" &&
					typeof ctx.body.username !== "string"
				) {
					throw new APIError("BAD_REQUEST", {
						code: "USERNAME_REQUIRED",
						message:
							"A username is required to create a Folderr account",
					});
				}

				if (ctx.path === "/api-key/create") {
					const session = await getSessionFromCtx(ctx);
					if (!session) return;

					const count = await ctx.context.adapter.count({
						model: "apikey",
						where: [
							{
								field: "referenceId",
								value: session.user.id,
							},
						],
					});

					if (count >= MAX_API_KEYS) {
						throw new APIError("FORBIDDEN", {
							message: `You may have a max of ${MAX_API_KEYS} api keys at any given time. Revoke one to make a new one`,
							code: "API_KEY_LIMIT_REACHED",
						});
					}
				}
			}),
			after: createAuthMiddleware(async (ctx) => {
				if (ctx.path !== "/sign-up/email" || config.signups === 0)
					return;
				const res = ctx.context.returned as SignUpResponse | undefined;
				if (
					isAPIError(ctx.context.returned) || // This is an error, we shouldn't modify it
					!res?.user ||
					res.user.username !== null
				)
					return;
				return ctx.json({
					...res,
					user: {
						...res.user,
						username: (ctx.body.username as string).toLowerCase(),
						displayUsername:
							ctx.body.displayUsername ??
							(ctx.body.username as string),
					},
				});
			}),
		},
		advanced: {
			database: {
				joins: true,
			},
		},
	});
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthUser = Auth["$Infer"]["Session"]["user"];
