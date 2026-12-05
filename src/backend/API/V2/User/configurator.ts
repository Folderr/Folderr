import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";
import Configurator from "../../../Structures/Utilities/sharex-configurator.js";

const path = "/sharex/config";
const method = "POST";

type RouteTypes = {
	Body: {
		token: string;
	};
	Querystring: {
		d?: string;
	};
};

function route(fastify: FastifyInstance, core: Core) {
	const configurator = new Configurator();
	fastify.route<RouteTypes>({
		method,
		url: path,
		schema: {
			tags: ["user"],
			description:
				"Builds ShareX upload configs for an API token. Pass d=file or d=link to download one as a .sxcu file",
			summary: "ShareX config",
			security: [{ apiKey: [] }, { loginCookie: [] }],
			body: {
				type: "object",
				properties: {
					token: { type: "string" },
				},
				required: ["token"],
			},
			querystring: {
				type: "object",
				properties: {
					d: {
						type: "string",
						description:
							'"file" or "link" downloads that config as a .sxcu file',
					},
				},
			},
			response: {
				"4xx": {
					examples: [
						{ code: 401, message: "Authorization failed." },
						{
							code: 406,
							message: "Invalid token or not your token",
						},
						{
							code: 400,
							message: "body must have required property 'token'",
						},
					],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
				// With d=file or d=link the matching config is sent as a .sxcu download instead
				200: {
					examples: [
						{
							message: [
								JSON.stringify({
									Version: "14.0.0",
									Name: "Folderr File",
									DestinationType:
										"ImageUploader, FileUploader",
									RequestMethod: "POST",
									RequestURL:
										"https://folderr.example.com/api/file",
									Headers: {
										Authorization:
											"eyJhbGciOiJFUzI1NiJ9.eyJ1aWQiOiIwMUpCOFo2UTNLNE05In0.c2lnbmF0dXJl",
									},
									Body: "MultipartFormData",
									FileFormName: "file",
									URL: "{response}",
								}),
								JSON.stringify({
									Version: "14.0.0",
									Name: "Folderr Link",
									DestinationType: "URLShortener",
									RequestMethod: "POST",
									RequestURL:
										"https://folderr.example.com/api/link",
									Headers: {
										Authorization:
											"eyJhbGciOiJFUzI1NiJ9.eyJ1aWQiOiIwMUpCOFo2UTNLNE05In0.c2lnbmF0dXJl",
									},
									Body: "JSON",
									Data: '{"url":"{input}"}',
									URL: "{response}",
								}),
							],
							code: 200,
						},
					],
					type: "object",
					properties: {
						message: {
							description:
								"The file upload config, then the link shortener config, as JSON text",
							type: "array",
							items: { type: "string" },
						},
						code: { type: "number" },
					},
				},
			},
		},
		preHandler: fastify.policy.requireUser,
		async handler(
			request: FastifyRequest<RouteTypes>,
			reply: FastifyReply,
		) {
			const user = fastify.requestUser(request);
			// Counts as a use of the key: Better Auth updates its last use and rate limit
			const { valid, key } = await fastify.auth.api.verifyApiKey({
				body: { key: request.body.token },
			});
			if (!valid || key?.referenceId !== user.id) {
				return reply.status(core.codes.notAccepted).send({
					code: core.codes.notAccepted,
					message: "Invalid token or not your token",
				});
			}

			const url = await core.Utils.determineHomeURL(request);
			const config = configurator.generateFiles(url, request.body.token);
			const download =
				request.query?.d === "file"
					? config[0]
					: request.query?.d === "link"
						? config[1]
						: undefined;
			if (download) {
				return reply
					.type("text/plain; charset=binary")
					.header(
						"Content-Disposition",
						`attachment; filename=Folderr-${request.query?.d === "file" ? "File" : "Link"}-Config.sxcu`,
					)
					.status(core.codes.ok)
					.send(download);
			}

			return reply
				.status(core.codes.ok)
				.send({ code: core.codes.ok, message: config });
		},
	});
	fastify.log.info(`Initialized POST ShareX Configurator at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
