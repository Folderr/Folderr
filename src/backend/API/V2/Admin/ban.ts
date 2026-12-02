import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals";
import type { NeoRoute } from "../../../Structures/neo-route";

const path = "/ban/:id";
const method = "POST";

type RouteTypes = {
	Body: {
		reason: string;
	};
	Params: {
		id: string;
	};
};

async function route(fastify: FastifyInstance, core: Core) {
	fastify.route<RouteTypes>({
		method,
		url: path,
		schema: {
			tags: ["admin"],
			description: "Bans a user (via email) from the service",
			summary: "Ban",
			security: [{ apiKey: [] }, { loginCookie: [] }],
			body: {
				type: "object",
				properties: {
					reason: { type: "string" },
				},
				required: ["reason"],
			},
			params: {
				type: "object",
				properties: {
					id: { type: "string" },
				},
				required: ["id"],
			},
			response: {
				"4xx": {
					examples: [
						{ code: 401, message: "Authorization failed." },
						{ code: 403, message: "Action forbidden" },
						{
							code: 400,
							message:
								"body must have required property 'reason'",
						},
						{ code: 400, message: "Missing requirements" },
						{ code: 1054, message: "User not found!" },
						{ code: 406, message: "BAN FAILED" },
					],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
				"2xx": {
					examples: [{ code: 200, message: "OK" }],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
			},
		},
		preHandler: fastify.policy.requireAdmin,
		async handler(
			request: FastifyRequest<RouteTypes>,
			reply: FastifyReply,
		) {
			const admin = request.server.requestUser(request); // Throws if the auth hook is missing
			if (!core.Utils.isValidFolderrId(request.params.id)) {
				return reply.status(core.codes.badReq).send({
					code: core.codes.badReq,
					message: "Missing requirements",
				});
			}

			const user = await core.db.findUser({ id: request.params.id });
			if (!user) {
				return reply.status(core.codes.notFound).send({
					code: core.Utils.foldCodes.dbNotFound,
					message: "User not found!",
				});
			}

			const ban = await core.db.addBan(
				user.email,
				user.id,
				request.body.reason,
			);
			if (!ban) {
				return reply.status(core.codes.notAccepted).send({
					code: core.codes.notAccepted,
					message: "BAN FAILED",
				});
			}

			// The ban itself first, so a mail problem can't leave the account active
			await core.db.markUserForDeletion(user.id);
			core.addDeleter(user.id);

			if (core.emailer.active) {
				try {
					const url = await core.Utils.determineHomeURL(request);
					await core.emailer.banEmail(
						user.email,
						request.body.reason,
						user.username,
						url,
					);
				} catch (error: unknown) {
					request.server.reportError(error, request, {
						user: admin,
						count: false,
					});
				}
			}

			return reply.status(core.codes.ok).send({
				code: core.codes.ok,
				message: "OK",
			});
		},
	});
	fastify.log.info(`Initialized POST Admin Ban at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
