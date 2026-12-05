import { apiKey } from "@better-auth/api-key";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth } from "better-auth/minimal";
import { admin, username } from "better-auth/plugins";
import type { Config } from "../handlers/config-handler";
import type { Connection } from "../Structures/Database/connection";
import * as authSchema from "../Structures/Database/Schemas/SQLite/auth";
import type { DeletionType } from "../Structures/Utilities/account-deletion";
import { databaseHooks } from "./auth-hooks";
import { accountDeletion } from "./plugins/deletion";
import { ac, roles } from "./roles.js";

export function createAuth(
	conn: Connection,
	config: Config["server"],
	onAccountDeletion: DeletionType,
) {
	const secretConfig =
		typeof config.authSecret === "string"
			? { secret: config.authSecret }
			: { secrets: config.authSecret };

	return betterAuth({
		...secretConfig,
		baseURL: config.url,
		databaseHooks: databaseHooks,
		database: drizzleAdapter(conn.db, {
			provider: conn.engine,
			schema: authSchema,
			usePlural: true,
		}),
		emailAndPassword: {
			enabled: true,
			minPasswordLength: 8,
			maxPasswordLength: 256,
			requireEmailVerification: config.signups === 2, // Signup mode 2 indicates a user must verify their email
			autoSignIn: config.signups !== 1,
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
			accountDeletion(onAccountDeletion),
		],
		user: {
			additionalFields: {
				approved: {
					type: "boolean",
					defaultValue: config.signups !== 1,
					input: false,
					index: true,
				},
			},
		},
		advanced: {
			database: {
				joins: true,
			},
		},
	});
}

export type Auth = ReturnType<typeof createAuth>;
