// Fastify plugin

import { fromNodeHeaders } from "better-auth/node";
import fp from "fastify-plugin";
import type { Config } from "../handlers/config-handler";
import type { Connection } from "../Structures/Database/connection";
import type Emailer from "../Structures/emailer";
import { requestDeletionFactory } from "../Structures/Utilities/account-deletion";
import { type Auth, type AuthUser, createAuth } from "./better-auth";
import Mirrors from "./mirrors";
import {
	requestUser,
	requireAdmin,
	requireUser,
	requireWebsiteSession,
} from "./policies";

const policy = Object.freeze({
	requireUser,
	requireAdmin,
	requireWebsiteSession,
});
type Policy = typeof policy;

declare module "fastify" {
	interface FastifyInstance {
		mirrors: Mirrors;
		requestUser: (request: FastifyRequest) => AuthUser;
		policy: Policy;
		auth: Auth;
	}
	interface FastifyRequest {
		user: AuthUser | null;
	}
}

export default fp<{
	connection: Connection;
	config: Config["server"];
	addDeleter: () => void;
	emailer: Emailer;
}>(
	async (fastify, { connection, config, addDeleter, emailer }) => {
		const { db, log } = fastify;
		log.info("[SecureCore] - Bootstrapping SecureCore into Fastify");

		// Decorations
		fastify.decorate("requestUser", requestUser);
		fastify.decorate("mirrors", new Mirrors(config.mirrorSecret));
		fastify.decorateRequest("user", null);

		if (config.signups === 2 && !emailer?.active) {
			throw new Error(
				"Folderr's email verification mode requires an active email configuration\nIf you do not wish to setup emails, then set the signup type to `closed`",
			);
		}

		// Authentication
		fastify.decorate(
			"auth",
			createAuth(
				connection,
				config,
				requestDeletionFactory(db, addDeleter, fastify.reportError),
				emailer,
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
