import type Core from "../core.js";

/** Re-queues accounts whose deletion didn't finish before the last shutdown */
export async function queuePendingDeletions(core: Core) {
	core.addDeleter();
}
