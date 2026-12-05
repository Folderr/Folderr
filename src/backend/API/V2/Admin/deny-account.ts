import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";

const path = "/verify";
const method = "DELETE";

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
			description: "Denies a pending signup and removes it",
			summary: "Deny account",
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
			// Search for the user, and if not found send in an error
			// Only signups still waiting for approval; they have no uploads to clean up yet
			const user = await core.db.findUser({ id: request.body.id });
			if (user?.approved !== false) {
				return reply.status(core.codes.notFound).send({
					code: core.Utils.foldCodes.noUserFound,
					message: "User not found!",
				});
			}

			// Removes the user with their sessions and accounts
			const { internalAdapter } = await fastify.auth.$context;
			await internalAdapter.deleteUser(user.id);
			core.logger.info(
				`User account denied by administrator (${user.username} - ${user.id})`,
			);
			return reply
				.status(core.codes.ok)
				.send({ code: core.codes.ok, message: "OK" });
		},
	});
	fastify.log.info(`Initialized DELETE Admin Deny Account at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
