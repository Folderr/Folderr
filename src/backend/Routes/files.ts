import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../internals.js";
import type { NeoRoute } from "../Structures/neo-route.js";
import { parseUploadName } from "../Structures/Utilities/upload-types.js";

// The /f, /i and /v prefixes all serve any upload; links use the one that suits
// the file's type, but it's only cosmetic
const path = [
	"/file/:id",
	"/f/:id",
	"/image/:id",
	"/i/:id",
	"/videos/:id",
	"/v/:id",
];
const method = "GET";

type RouteTypes = { Params: { id: string } };

function route(fastify: FastifyInstance, core: Core) {
	const handler = async (
		request: FastifyRequest<RouteTypes>,
		reply: FastifyReply,
	) => {
		// The link names the file as <id>.<ext>, or just <id> when it has no extension
		const { id, ext } = parseUploadName(request.params.id);
		const upload = await core.db.findFile({
			id,
			ext,
			markedForDeletion: false,
		});
		if (!upload) {
			reply.callNotFound();
			return reply;
		}

		// An account being deleted stops serving its uploads straight away
		const owner = await core.db.findUser({
			id: upload.owner,
			deleting: false,
		});
		if (!owner) {
			core.addDeleter(upload.owner);
			reply.callNotFound();
			return reply;
		}

		return core.storage.sendUpload(
			upload.id,
			upload.ext,
			upload.contentType,
			reply,
		);
	};

	for (const url of path) {
		fastify.route<RouteTypes>({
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

	fastify.log.info(`Initialized GET Files at ${path.join(", ")}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
