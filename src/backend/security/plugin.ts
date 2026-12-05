// Fastify plugin

import { fromNodeHeaders } from "better-auth/node";
import fp from "fastify-plugin";
import type { Logger } from "pino";
import type { Config } from "../handlers/config-handler";
import type { Connection } from "../Structures/Database/connection";
import type { User } from "../Structures/Database/db-class";
import type { LoggerLevels } from "../Structures/logger";
import { requestDeletionFactory } from "../Structures/Utilities/account-deletion";
import { type Auth, createAuth } from "./better-auth";
import { loadKeys } from "./keys";
import Mirrors from "./mirrors";
import { dummyHash } from "./passwords";
import {
	logoutPolicy,
	requestUser,
	requireAdmin,
	requireOwner,
	requirePasswordConfirmation,
	requireSessionOrPassword,
	requireUser,
} from "./policies";
import AuthorizationTokens from "./tokens";

const policy = Object.freeze({
	requireUser,
	requireAdmin,
	requireOwner,
	requireSessionOrPassword,
	requirePasswordConfirmation,
	logoutPolicy,
});
type Policy = typeof policy;

declare module "fastify" {
	interface FastifyInstance {
		tokens: AuthorizationTokens;
		mirrors: Mirrors;
		requestUser: (request: FastifyRequest) => User;
		policy: Policy;
		auth: Auth;
	}
	interface FastifyRequest {
		user: User | null;
	}
}

export default fp<{
	connection: Connection;
	config: Config["server"];
	addDeleter: () => void;
}>(
	async (fastify, { connection, config, addDeleter }) => {
		const { db, log } = fastify;
		log.info("[SecureCore] - Bootstrapping SecureCore into Fastify");
		const keys = await loadKeys(db);
		const tokens = new AuthorizationTokens(
			db,
			log as Logger<LoggerLevels>,
			keys,
		);

		// Decorations
		fastify.decorate("requestUser", requestUser);
		fastify.decorate("tokens", tokens);
		fastify.decorate("mirrors", new Mirrors(keys));
		fastify.decorateRequest("user", null);

		// Authentication
		fastify.decorate(
			"auth",
			createAuth(
				connection,
				config,
				requestDeletionFactory(db, addDeleter, fastify.reportError),
			),
		);

		fastify.route({
			method: ["GET", "POST"],
			url: "/api/auth/*",
			async handler(request, reply) {
				try {
					const url = new URL(
						request.url,
						`http://${request.headers.host}`,
					);

					const headers = fromNodeHeaders(request.headers);

					const req = new Request(url.toString(), {
						method: request.method,
						headers,
						// Replace with alternative perhaps?
						...(request.body
							? { body: JSON.stringify(request.body) }
							: {}),
					});

					const response = await request.server.auth.handler(req);

					reply.status(response.status);
					response.headers.forEach((value, key) => {
						reply.header(key, value);
					});
					return reply.send(
						response.body ? await response.text() : null,
					);
				} catch (error: unknown) {
					request.server.reportError(
						new Error("Authorization Error", { cause: error }),
						request,
						{ count: false },
					);
					return reply.status(request.server.codes.internalErr).send({
						error: "Internal authentication error",
						code: "AUTH_FAILURE",
					});
				}
			},
		});

		// Checks
		fastify.decorate("policy", policy);

		await dummyHash(); // Pre-load the timing attack dummy
		log.info(
			"[SecureCore] - SecureCore successfully bootstrapped into Fastify",
		);
	},
	{
		name: "SecureCore",
		dependencies: ["@fastify/cookie"],
		decorators: { fastify: ["db"] },
	},
);
