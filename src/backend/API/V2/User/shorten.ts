import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Options } from "got";
import type { Core } from "../../../internals.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";
import {
	isIPHost,
	noPrivateDnsLookup,
	testMirrorURL,
} from "../../../security/url-safety.js";

const path = "/link";
const method = "POST";

type RouteTypes = {
	Body: {
		url: string;
	};
};

function route(fastify: FastifyInstance, core: Core) {
	fastify.route<RouteTypes>({
		method,
		url: path,
		schema: {
			tags: ["user"],
			description:
				"Shortens a public http or https URL and returns the short link. Private, local and IP-address URLs are refused",
			summary: "Shorten link",
			security: [{ apiKey: [] }, { loginCookie: [] }],
			body: {
				type: "object",
				properties: {
					url: { type: "string" },
				},
				required: ["url"],
			},
			response: {
				"4xx": {
					examples: [
						{ code: 401, message: "Authorization failed." },
						{
							code: 400,
							message: "body must have required property 'url'",
						},
						{ code: 1022, message: "URL not found!" },
					],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
				200: {
					examples: ["https://folderr.example.com/l/aB3xK9q"],
					type: "string",
				},
			},
		},
		preHandler: fastify.policy.requireUser,
		async handler(
			request: FastifyRequest<RouteTypes>,
			reply: FastifyReply,
		) {
			const auth = fastify.requestUser(request);

			// Every way this can fail gets the same response, so it can't be used to
			// probe which hosts exist or are reachable from this server
			let url: URL;
			try {
				url = new URL(request.body.url);
				if (
					!["http:", "https:"].includes(url.protocol) ||
					isIPHost(url.href)
				) {
					throw new Error("URL DISALLOWED");
				}

				await fastify.got.head(url.href, {
					timeout: 3000,
					retry: 0,
					maxRedirects: 1,
					// Rejects names that resolve to private addresses. IP literals never
					// reach a lookup, so those are checked above and on every redirect.
					// got types this as an overloaded function, but Node only ever calls
					// the (hostname, options, callback) form that this implements
					lookup: noPrivateDnsLookup as unknown as Options["lookup"],
					hooks: {
						beforeRedirect: [
							(options) => {
								if (isIPHost(options.url.href)) {
									throw new Error("URL DISALLOWED");
								}
							},
						],
					},
				});
			} catch (error: unknown) {
				if (error instanceof Error) {
					core.logger.debug(
						`Shorten rejected a URL: ${error.message}`,
					);
				}

				return reply.status(core.codes.notFound).send({
					code: core.Utils.foldCodes.shortUrlNotFound,
					message: "URL not found!",
				});
			}

			const ID = await core.Utils.genShortId();
			await core.db.makeLink(ID, auth.id, url.toString());

			const responseURL = request.headers.responseurl;
			const base =
				typeof responseURL === "string" &&
				(await core.db.listMirrors(auth.id)).includes(responseURL) &&
				(await testMirrorURL(fastify.got, responseURL))
					? responseURL
					: await core.Utils.determineHomeURL(request);
			return reply.status(core.codes.ok).send(`${base}/l/${ID}`);
		},
	});
	fastify.log.info(`Initialized POST User Shorten at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
