import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";

const path = "/verify";
const method = "POST";

type RouteTypes = {
	Body: {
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
				"Accepts a pending signup and turns it into an account",
			summary: "Verify account",
			security: [{ apiKey: [] }, { loginCookie: [] }],
			body: {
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
							message: "body must have required property 'id'",
						},
						{ code: 1008, message: "User not found!" },
					],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
				201: {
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
			const auth = fastify.requestUser(request);

			// Only signups still waiting for approval
			const user = await core.db.findUser({ id: request.body.id });
			if (user?.approved !== false) {
				return reply.status(core.codes.notFound).send({
					code: core.Utils.foldCodes.noUserFound,
					message: "User not found!",
				});
			}

			// Through Better Auth, so its hooks see the change. The session hook lets them in from now on
			const { internalAdapter } = await fastify.auth.$context;
			await internalAdapter.updateUser(user.id, { approved: true });
			core.logger.info(
				`User account ${user.username} (${user.id}) granted by administrator ${auth.username} (${auth.id})`,
			);
			return reply
				.status(core.codes.created)
				.send({ code: core.codes.ok, message: "OK" });
		},
	});
	fastify.log.info(`Initialized POST Admin Verify Account at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
