import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";

const path = "/account";
const method = "PATCH";

type RouteTypes = {
	Body: {
		privacy: {
			dataCollection: boolean;
		};
	};
};

function route(fastify: FastifyInstance, core: Core) {
	fastify.route<RouteTypes>({
		method,
		url: path,
		schema: {
			tags: ["user"],
			description:
				"Changes the signed-in user's privacy settings. Username, email and password changes go through Better Auth at /api/auth (update-user, change-email, change-password)",
			summary: "Update account",
			security: [{ username: [], password: [] }, { loginCookie: [] }],
			body: {
				type: "object",
				properties: {
					privacy: {
						type: "object",
						properties: {
							dataCollection: { type: "boolean" },
						},
						required: ["dataCollection"],
						additionalProperties: false,
					},
				},
				required: ["privacy"],
				additionalProperties: false,
			},
			response: {
				"4xx": {
					examples: [{ code: 401, message: "Authorization failed." }],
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
		preHandler: fastify.policy.requireSessionOrPassword,
		async handler(
			request: FastifyRequest<RouteTypes>,
			reply: FastifyReply,
		) {
			const auth = fastify.requestUser(request);
			await core.db.updatePrivacy(
				auth.id,
				request.body.privacy.dataCollection,
			);

			return reply
				.status(request.server.codes.ok)
				.send({ code: request.server.codes.ok, message: "OK" });
		},
	});
	fastify.log.info(`Initialized PATCH User Account at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
