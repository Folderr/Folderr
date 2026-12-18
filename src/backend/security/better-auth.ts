import { apiKey } from "@better-auth/api-key";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { softUserDeletion } from "@folderr-dev/better-auth-soft-deletions";
import { createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { admin, username } from "better-auth/plugins";
import type { Config } from "../handlers/config-handler";
import type { Connection } from "../Structures/Database/connection";
import * as authSchema from "../Structures/Database/Schemas/SQLite/auth";
import type Emailer from "../Structures/emailer.js";
import type { DeletionType } from "../Structures/Utilities/account-deletion";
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
	return betterAuth({
		...secretConfig,
		appName: "Folderr",
		baseURL: config.url,
		database: adapter,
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
			username(),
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
				if (SETS_PASSWORD.includes(ctx.path)) {
					const pass = ctx.body?.newPassword ?? ctx.body?.password;
					if (typeof pass === "string") passwordChecks(pass);
				}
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
