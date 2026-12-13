import { BASE_ERROR_CODES, type BetterAuthPlugin } from "better-auth";
import {
	APIError,
	createAuthMiddleware,
	getSessionFromCtx,
} from "better-auth/api";
import { z } from "zod";
import { DELETION_ERROR_CODES } from "./errors.js";
import type { CanDeleteRole, UserWithDeletion } from "./types.js";

// Admin plugin routes that change a user: refused for users being deleted or deleted
const endpointsDisallowModification = [
	"/admin/set-role",
	"/admin/update-user",
	"/admin/unban-user",
	"/admin/ban-user",
	"/admin/impersonate-user",
	"/admin/set-user-password",
] as const;

const disallowedBodyRequirements = z.object({
	userId: z.string().nonempty(),
});

/**
 * Hooks on the admin plugin's routes. They refuse to change users that are being deleted or
 * were deleted, replace `/admin/remove-user`, and hold `/admin/ban-user` to the same role ranking
 * as this plugin's own endpoints (the admin plugin only checks the `user: ["ban"]` permission).
 */
export const createHooks = (
	canDeleteRole: CanDeleteRole,
	disableBetterAuthBanning: boolean,
) => {
	// Admin plugin routes this plugin replaces outright, and the error that says what replaced each.
	// Built per instance: a module-level list would leak one instance's options into every other
	const replaced = new Map<
		string,
		(typeof DELETION_ERROR_CODES)[
			| "ENDPOINTS_REPLACED"
			| "BAN_ENDPOINT_REPLACED"]
	>([["/admin/remove-user", DELETION_ERROR_CODES.ENDPOINTS_REPLACED]]);
	if (disableBetterAuthBanning) {
		replaced.set(
			"/admin/ban-user",
			DELETION_ERROR_CODES.BAN_ENDPOINT_REPLACED,
		);
	}
	const modify: readonly string[] = endpointsDisallowModification.filter(
		(path) => !replaced.has(path),
	);
	const endpointsToMatch = [...modify, ...replaced.keys()];

	const disallowedHookHandler = createAuthMiddleware(async (ctx) => {
		// Return 401 if the session doesn't exist
		const session = await getSessionFromCtx(ctx);
		if (!session) return;

		const replacement = replaced.get(ctx.path);
		if (replacement) {
			throw APIError.from("GONE", replacement);
		}
		if (!modify.includes(ctx.path)) return;

		if (!ctx.body)
			throw APIError.from(
				"BAD_REQUEST",
				BASE_ERROR_CODES.BODY_MUST_BE_AN_OBJECT,
			);

		const body = z.safeParse(disallowedBodyRequirements, ctx.body);
		if (!body.success) {
			throw new APIError("BAD_REQUEST", { message: body.error.message });
		}

		const user = (await ctx.context.internalAdapter.findUserById(
			body.data.userId,
		)) as UserWithDeletion | null;
		if (!user) {
			throw APIError.from("NOT_FOUND", BASE_ERROR_CODES.USER_NOT_FOUND);
		}

		if (user.deletedAt) {
			throw APIError.from("GONE", DELETION_ERROR_CODES.USER_DELETED);
		}

		if (user.deletionRequestedAt) {
			throw APIError.from(
				"CONFLICT",
				DELETION_ERROR_CODES.USER_ALREADY_DELETING,
			);
		}

		if (ctx.path === "/admin/ban-user") {
			const actorRole = session.user.role as string;
			if (!canDeleteRole({ actorRole, targetRole: user.role })) {
				throw APIError.from(
					"FORBIDDEN",
					DELETION_ERROR_CODES.CANNOT_BAN_USER,
				);
			}
		}
	});

	return {
		before: [
			{
				matcher: (context) => {
					if (context.path) {
						return endpointsToMatch.includes(context.path);
					}

					return false;
				},
				handler: disallowedHookHandler,
			},
		],
	} satisfies BetterAuthPlugin["hooks"];
};
