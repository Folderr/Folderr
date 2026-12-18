import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals.js";
import { WARNING_TITLE } from "../../../Structures/constants/index.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";

const path = "/warn/:id";
const method = "POST";

type RouteTypes = {
	Body: {
		reason: string;
	};
	Params: {
		id: string;
	};
};

function route(fastify: FastifyInstance, core: Core) {
	fastify.route<RouteTypes>({
		method,
		url: path,
		schema: {
			tags: ["admin"],
			description:
				"Warns a user. The warning shows in their notifications and, if the emailer is on, is emailed to them",
			summary: "Warn",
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
						{
							code: 400,
							message: "Requirements missing or invalid!",
						},
						{ code: 1054, message: "User not found!" },
					],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
				200: {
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
					message: "Requirements missing or invalid!",
				});
			}

			const user = await core.db.findUser({ id: request.params.id });
			if (!user) {
				return reply.status(core.codes.notFound).send({
					code: core.Utils.foldCodes.dbNotFound,
					message: "User not found!",
				});
			}

			const id = core.Utils.genNotifyID();
			// An insert either adds the row or throws, so there's no "not added" case to answer
			await core.db.addNotification(request.params.id, {
				id,
				title: WARNING_TITLE,
				content: `You were warned for: ${request.body.reason}`,
			});

			if (core.emailer.active) {
				try {
					const url = await core.Utils.determineHomeURL(request);
					await core.emailer.warnEmail(
						user.email,
						request.body.reason,
						user.username ?? user.name,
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
	fastify.log.info(`Initialized POST Admin Warn User at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
