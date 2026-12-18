import { fromNodeHeaders } from "better-auth/node";
import type {
	FastifyReply,
	FastifyRequest,
	preHandlerAsyncHookHandler,
} from "fastify";
import codes from "../Structures/Utilities/status-codes.js";
import type { AuthUser } from "./better-auth";
import { adminRoles, type rolesStrings, userRoles } from "./roles";

async function grabSession(
	request: FastifyRequest,
	options?: { apiAllowed: boolean },
) {
	const headers = fromNodeHeaders(request.headers);
	if (!options?.apiAllowed) headers.delete("x-api-key");
	const session = await request.server.auth.api.getSession({
		headers,
		returnHeaders: true,
	});
	return session ?? null;
}

function requireRole(
	allowed: rolesStrings[],
	apiAllowed: boolean,
): preHandlerAsyncHookHandler {
	return async (request: FastifyRequest, reply: FastifyReply) => {
		const session = await grabSession(request, { apiAllowed });
		const user = session.response?.user;
		const cookies = session.headers?.getSetCookie() ?? [];
		if (cookies.length > 0) {
			reply.header("set-cookie", cookies);
		}
		if (!user?.role) {
			return reply.status(codes.unauth).send({
				code: codes.unauth,
				message: "Authorization failed",
			});
		}

		const roles = user.role.split(","); // Edge-case: Split multiple roles into an array
		// Determine if roles intersects with the allowed roles
		// If it does then we have an *authorized* and authenticated user
		const hasAllowedRole = roles.some((r) =>
			allowed.includes(r as rolesStrings),
		);

		if (!hasAllowedRole) {
			return reply.status(codes.forbidden).send({
				code: codes.forbidden,
				message: "Action forbidden",
			});
		}

		request.setDecorator("user", user);
	};
}

// The actual policies as Fastify hook handlers
export function requestUser(request: FastifyRequest): AuthUser {
	if (!request.user) {
		throw new Error(
			`${request.routeOptions.url} has no user and requires one`,
		);
	}
	return request.user;
}

export const requireUser = requireRole([...userRoles, ...adminRoles], true);
export const requireAdmin = requireRole(adminRoles, true);
export const requireWebsiteSession = requireRole(
	[...userRoles, ...adminRoles],
	false,
);
