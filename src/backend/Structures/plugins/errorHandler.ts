import type {
	FastifyError,
	FastifyInstance,
	FastifyPluginAsync,
	FastifyRequest,
} from "fastify";
import fp from "fastify-plugin";
import { FolderrError } from "../folderr-error.js";
import { clearUploadHeaders } from "../Utilities/upload-types.js";

// Unhandled errors a route can have before it's taken offline
const MAX_ERRORS = 5;

/** The fields an error report reads. Fits both the engine's user row and Better Auth's session user */
export type ReportUser = { id: string; username?: string | null };

export type ReportOptions = {
	/** The signed-in user. Attached to the Sentry event only if their profile allows data collection */
	user?: ReportUser;
	/** Counts towards taking the route offline. Defaults to true */
	count?: boolean;
};

/** Logs an error, reports it to Sentry and counts it against the route. Never sends a response. Logs expected errors which don't count towards taking a route offline */
export type ReportError = (
	error: unknown,
	request?: FastifyRequest,
	options?: ReportOptions,
) => void;

const routeOf = (request: FastifyRequest) =>
	`${request.routeOptions.method}:${request.routeOptions.url}`;

const errorHandlerPlugin: FastifyPluginAsync = async (
	instance: FastifyInstance,
) => {
	const errorCounts = new Map<string, number>();
	const adminNotified = new Set<string>();

	const reportError: ReportError = (error, request, options = {}) => {
		const route = request && !request.is404 ? routeOf(request) : undefined;
		// We still notify the instance logs of errors that Folderr considers "expected" (ex: Email server is slow)
		// However we don't really need to record this as a genuine problem and take a route offline
		if (error instanceof FolderrError && error.expected) {
			instance.log.warn(
				{ err: error, route, reqId: request?.id },
				"Expected error",
			);
			instance.sentry.withScope((scope) => {
				scope.setLevel("warning");
				scope.setFingerprint([
					"expected",
					error.name,
					error.code ?? "unknown",
				]);
				scope.setTag("kind", error.name);
				if (route) {
					scope.setTag("route", route);
				}
				instance.sentry.captureException(error);
			});
			return;
		}

		if (route && options.count !== false) {
			errorCounts.set(route, (errorCounts.get(route) ?? 0) + 1);
		}

		instance.log.error(
			{ err: error, route, reqId: request?.id },
			"Unhandled error",
		);
		const capture = (dataCollection: boolean) =>
			instance.sentry.withScope((scope) => {
				if (error instanceof Error) scope.setTag("kind", error.name);

				if (request) {
					scope.setTag("route", route);
					scope.addEventProcessor((event) =>
						instance.sentry.addRequestDataToEvent(
							event,
							request.raw,
							{
								include: { ip: false, user: false },
							},
						),
					);
				}

				if (options.user && dataCollection) {
					scope.setUser({
						id: options.user.id,
						username: options.user.username ?? undefined,
					});
				}

				instance.sentry.captureException(error);
			});

		if (!options.user) {
			capture(false);
			return;
		}
		// The choice lives in the profile. If it can't be read, report without the user
		instance.db
			.findProfile(options.user.id)
			.then(
				(profile) => profile.privacy.dataCollection,
				() => false,
			)
			.then(capture);
	};

	instance.decorate("reportError", reportError);

	// A route with too many unhandled errors is taken offline, and admins are told once
	instance.addHook("onRequest", async (request, reply) => {
		const route = routeOf(request);
		if ((errorCounts.get(route) ?? 0) < MAX_ERRORS) {
			return;
		}

		instance.setRouteFailed(route);
		if (!adminNotified.has(route)) {
			adminNotified.add(route);
			instance.log.error(
				`Route ${route} is offline after ${MAX_ERRORS} errors`,
			);
			await instance.db.makeAdminNotify(
				instance.utils.genFolderrId(),
				`Route ${route} is offline after ${MAX_ERRORS} errors`,
				`System Endpoint Failure: ${route}`,
			);
		}

		return reply.code(503).send({
			code: 503,
			message: "This endpoint is offline after repeated errors",
		});
	});

	// The app's only error handler. Client mistakes (e.g. a request that fails its schema)
	// keep their 4xx; they aren't reported or counted, so bad requests can't take a route offline
	instance.setErrorHandler(
		async (
			error: FastifyError | FolderrError,
			request: FastifyRequest,
			reply,
		) => {
			// Fastify's own errors (bad JSON, body too large…) carry a statusCode too
			const status = error.statusCode ?? 500;
			const foldCode =
				error instanceof FolderrError ? error.foldCode : undefined;

			const toAnswerOrNotToAnswer =
				(error instanceof FolderrError && error.expected) ||
				(error as FastifyError).validation !== undefined ||
				(400 <= status && status < 500);

			if (toAnswerOrNotToAnswer) {
				// Expected errors (e.g. a mail timeout) are logged and sent to Sentry as warnings, never counted.
				// Other 4xx are the client's mistake: not reported, so bad requests can't take a route offline
				if (error instanceof FolderrError && error.expected) {
					reportError(error, request);
				}

				// e.g. a bad Range on an upload
				clearUploadHeaders(reply);

				return reply.code(status).send({
					code: foldCode
						? instance.utils.foldCodes[foldCode]
						: status,
					message: error.message,
				});
			}

			// Unexpected: logged, reported and counted
			reportError(error, request);
			// The fold code says what failed (e.g. 1062 for an email) without giving away the details
			return reply.code(500).send({
				code: foldCode ? instance.utils.foldCodes[foldCode] : 500,
				message: "An internal error occurred",
			});
		},
	);

	instance.log.debug("Error handler plugin registered");
};

export default fp(errorHandlerPlugin, ">=4.x");
