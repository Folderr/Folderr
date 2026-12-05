import type DBClass from "../Database/db-class.js";
import type { ReportError } from "../plugins/errorHandler.js";

/**
 * Starts deleting an account. Nothing is removed here: the account is shut out and its uploads are
 * marked, then the deletion queue removes the files and scrubs the user once none are left
 * (see db.scrubUser). Safe to call twice for the same account.
 *
 * Tools at hand:
 * - `(await fastify.auth.$context).internalAdapter`:
 *   - `updateUser(id, { deletionRequestedAt, banned, banReason })` writes through Better Auth
 *   - `deleteUserSessions(id)` signs the user out everywhere
 *   A banned user can't sign in again, and Better Auth's API key plugin refuses their keys.
 * - `core.db.markFilesForDeletion(id)` hides their uploads and hands them to the queue
 * - `core.addDeleter(id)` wakes the deletion queue
 */
export async function requestDeletion(
	db: DBClass,
	addDeleter: () => void,
	userId: string,
): Promise<void> {
	// TODO(human): shut the account out, mark its uploads, then wake the queue
	await db.markFilesForDeletion(userId);
	addDeleter(); // AWAKEN, MY CHILD AND DELETE THOSE WHO WISH TO CEASE THEIR EXISTENCE HERE
}

export type DeletionType = (id: string, username: string) => Promise<boolean>;

export function requestDeletionFactory(
	db: DBClass,
	addDeleter: () => void,
	reportError: ReportError,
): DeletionType {
	return async (id: string, username: string) => {
		try {
			await requestDeletion(db, addDeleter, id);
			return true;
		} catch (error: unknown) {
			reportError(error, undefined, {
				user: {
					id,
					username,
				},
			});
			return false;
		}
	};
}
