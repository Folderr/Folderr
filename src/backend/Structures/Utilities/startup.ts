import type Core from "../core.js";

/** Re-queues accounts whose deletion didn't finish before the last shutdown */
export async function queuePendingDeletions(core: Core) {
	const users = await core.db.findUsersMarkedForDeletion();

	for (const user of users) {
		core.addDeleter(user);
	}
}
