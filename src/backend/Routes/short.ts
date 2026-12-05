import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../internals.js";
import type { NeoRoute } from "../Structures/neo-route.js";

const path = ["/link/:id", "/l/:id"];
const method = "GET";

function route(fastify: FastifyInstance, core: Core) {
	const handler = async (
		request: FastifyRequest<{ Params: { id: string } }>,
		reply: FastifyReply,
	) => {
		// The app's not-found handler answers with the frontend's 404 page and a 404 status.
		// callNotFound() sends asynchronously, so return the reply to tell Fastify it's handled
		const short = await core.db.findLink({ id: request.params.id });
		if (!short) {
			reply.callNotFound();
			return reply;
		}

		// An account being deleted stops serving its links straight away
		const owner = await core.db.findUser({
			id: short.owner,
			deleting: false,
		});
		if (!owner) {
			core.addDeleter(short.owner);
			reply.callNotFound();
			return reply;
		}

		return reply.redirect(short.link.trim());
	};

	for (const url of path) {
		fastify.route({
			method,
			url,
			schema: {
				hide: true, // A page, not part of the API docs
				params: {
					type: "object",
					properties: { id: { type: "string" } },
					required: ["id"],
				},
			},
			handler,
		});
	}

	fastify.log.info(`Initialized GET Short Links at ${path.join(", ")}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
