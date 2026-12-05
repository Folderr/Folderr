import type { MultipartFile } from "@fastify/multipart";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Core } from "../../../internals.js";
import type { NeoRoute } from "../../../Structures/neo-route.js";
import {
	MAX_UPLOAD_LABEL,
	uploadExtension,
	uploadName,
} from "../../../Structures/Utilities/upload-types.js";
import { isExecutableExtension } from "../../../security/files.js";
import { testMirrorURL } from "../../../security/url-safety.js";

const path = "/file";
const method = "POST";

function route(fastify: FastifyInstance, core: Core) {
	fastify.route({
		method,
		url: path,
		schema: {
			tags: ["user"],
			description:
				"Uploads a file (multipart) and returns its link. Executables, and files whose contents don't match their extension, are refused",
			summary: "Upload file",
			security: [{ apiKey: [] }, { loginCookie: [] }],
			response: {
				"4xx": {
					examples: [
						{ code: 401, message: "Authorization failed." },
						{ code: 1001, message: "File not found!" },
						{
							code: 400,
							message:
								"Invalid Upload, must be content-type multipart/form-data",
						},
						{ code: 400, message: "Multipart Boundary Required" },
						{
							code: 1000,
							message:
								"File failed to be parsed! Was the file correct? Was the request aborted?",
						},
						{
							code: 1004,
							message:
								"File is too large. The maximum size is 10 GB",
						},
						{ code: 1056, message: "Unsupported file extension" },
						{
							code: 1056,
							message: "Executable files aren't allowed",
						},
						{
							code: 1003,
							message:
								"The file's contents don't match its extension",
						},
					],
					type: "object",
					properties: {
						message: { type: "string" },
						code: { type: "number" },
					},
				},
				200: {
					examples: ["https://folderr.example.com/i/aB3xK9q.png"],
					type: "string",
				},
			},
		},
		preHandler: [
			fastify.policy.requireUser,
			async (request, reply) => {
				// The function itself doesn't need anything async, but the transpiler won't typecheck otherwise.
				if (!request.isMultipart()) {
					return reply.status(request.server.codes.badReq).send({
						code: request.server.codes.badReq,
						message:
							"Invalid Upload, must be content-type multipart/form-data",
					});
				}
			},
		],
		async handler(request: FastifyRequest, reply: FastifyReply) {
			const auth = fastify.requestUser(request);

			let file: MultipartFile | undefined;
			try {
				file = await request.file();
			} catch (error: unknown) {
				if (
					error instanceof Error &&
					error.message === "Multipart: Boundary not found"
				) {
					return reply.status(request.server.codes.badReq).send({
						code: request.server.codes.badReq,
						message: "Multipart Boundary Required",
					});
				}

				throw error;
			}

			if (!file?.file) {
				return reply.status(request.server.codes.badReq).send({
					code: core.Utils.foldCodes.noFile,
					message: "File not found!",
				});
			}

			// The name comes from the upload's headers, so these checks run before any
			// of the file is read. Draining it lets the request finish.
			const ext = uploadExtension(file.filename);
			// "" means no extension, which is fine; undefined means an unusable one
			if (ext === undefined) {
				file.file.resume();
				return reply
					.status(request.server.codes.unprocessableContent)
					.send({
						code: core.Utils.foldCodes.securityError,
						message: "Unsupported file extension",
					});
			}

			if (isExecutableExtension(ext)) {
				file.file.resume();
				return reply
					.status(request.server.codes.unprocessableContent)
					.send({
						code: request.server.utils.foldCodes.securityError,
						message: "Executable files aren't allowed",
					});
			}

			const id = await core.Utils.genShortId();
			// Writes, checks what the file really is, and stores it under the extension its
			// contents show (photo.jpeg -> .jpg). If save throws, the file is removed and the
			// error comes back out unchanged, so the error handler still sees it.
			const result = await core.storage.writeUpload(id, ext, file.file, {
				report: (error) => request.server.reportError(error, request),
				save: async (stored) => {
					await core.db.makeFile(id, auth.id, {
						contentType: stored.contentType,
						ext: stored.extension,
					});
				},
			});

			const tooLarge = () =>
				reply.status(request.server.codes.contentTooLarge).send({
					code: core.Utils.foldCodes.fileSizeLimit,
					message: `File is too large. The maximum size is ${MAX_UPLOAD_LABEL}`,
				});
			const refused = (code: number, message: string) =>
				reply
					.status(request.server.codes.unprocessableContent)
					.send({ code, message });

			switch (result.status) {
				case "bad request":
					return reply.status(request.server.codes.badReq).send({
						code: request.server.utils.foldCodes.fileParserError,
						message:
							"File failed to be parsed! Was the file correct? Was the request aborted?",
					});
				case "too large":
					return tooLarge();
				case "security violation":
					if (result.details === "mime mismatch")
						return refused(
							request.server.utils.foldCodes.fileMimeError,
							"The file's contents don't match its extension",
						);
					return refused(
						request.server.utils.foldCodes.securityError,
						result.details === "executable disallowed"
							? "Executable files aren't allowed"
							: "Unsupported file extension",
					);
			}

			const responseURL = request.headers.responseurl;
			const base =
				typeof responseURL === "string" &&
				(await core.db.listMirrors(auth.id)).includes(responseURL) &&
				(await testMirrorURL(fastify.got, responseURL))
					? responseURL
					: await core.Utils.determineHomeURL(request);
			// The type only picks the link's /f, /i or /v prefix; any of them serves the file
			const { type, extension } = result.data;
			return reply
				.status(request.server.codes.ok)
				.send(`${base}/${type[0]}/${uploadName(id, extension)}`);
		},
	});
	fastify.log.info(`Initialized POST User Upload at ${path}`);
}

export default {
	enabled: true,
	method,
	path,
	route,
} satisfies NeoRoute;
