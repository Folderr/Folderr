import type { InternalAdapter } from "better-auth";
import type { UserWithDeletion } from "./types.js";

/**
 * Scrubs the users identity from the app, should only be ran after the user is *confirmed* to be soft deleted properly
 * If using the api keys plugin you need to delete those yourself
 * @param internalAdapter The internal adapter from Better Auth
 * @param userId The ID of the user to scrub
 * @param [banned=false] Whether or not the user was actually banned
 * @async
 *
 */
export async function scrubUser(
	internalAdapter: InternalAdapter,
	user: UserWithDeletion,
	banned: boolean = false,
) {
	let update: {
		name: string;
		email: string;
		banReason: string;
		displayUsername?: null;
		username?: null;
	} = {
		name: "Deleted user",
		email: `deleted.${user.id}@deleted.invalid`,
		banReason: user.banReason ?? "This user is deleted",
	};
	if (banned) {
		update = {
			name: "Banned user",
			email: `banned.${user.id}@banned.invalid`,
			banReason: user.banReason ?? "This user is banned",
		};
	}
	if (user.username) {
		update.username = null;
		update.displayUsername = null;
	}
	const scrubbedUser = await internalAdapter.updateUser(user.id, {
		...update,
		banned: true,
		banExpires: null, // A deleted user stays banned for good
		image: null,
		emailVerified: false, // We obviously couldn't verify this email if it was scrubbed
		deletionRequestedAt: null,
		deletedAt: new Date(), // Replaces deletionRequestedAt as the lock the hooks check
	});
	await internalAdapter.deleteAccounts(user.id);
	await internalAdapter.deleteUserSessions(user.id);
	await internalAdapter.deleteVerificationByIdentifier(user.email);
	return scrubbedUser;
}
