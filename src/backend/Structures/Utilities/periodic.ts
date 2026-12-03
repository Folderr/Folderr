import { setImmediate as yieldToRequests } from "node:timers/promises";
import type { UploadManager } from "../../upload-managers/manager.js";
import type DBClass from "../Database/db-class.js";
import logger from "../logger.js";

export async function tokenPurger(db: DBClass): Promise<void> {
	const purge = async () => {
		try {
			logger.debug("DB Maintenance - Deleting expired tokens");
			const count = await db.purgeExpiredTokens();
			if (count > 0)
				logger.info(`DB Maintenance - Deleted ${count} expired tokens`);
		} catch (error) {
			if (
				!(
					error instanceof Error &&
					error.message.startsWith("DB > NOT IMPLEMENTED")
				)
			) {
				logger.error(error);
			}
		}
	};
	await purge();
	const HOUR = 60 * 60 * 1000; // An hour, in milliseconds
	setInterval(purge, HOUR).unref();
}

// Marked uploads read per sweep. Whatever is left waits for the next one
const SWEEP_PAGE = 500;
// Files removed at once, so the sweep doesn't fill Node's file thread pool (shared with serving uploads)
const SWEEP_BATCH = 8;

/**
 * Finishes deleting uploads that are marked for deletion but still exist, e.g. because removing
 * the file failed or the server stopped part way. Runs now, then hourly.
 * Each pass reads one page and tries each file once, so a file that keeps failing is retried
 * next hour instead of in a loop. Every step is safe to repeat, so racing a delete request is fine.
 */
export function markedFileSweeper(db: DBClass, storage: UploadManager): void {
	let running = false;
	const sweep = async () => {
		if (running) return;
		running = true;
		try {
			const files = await db.listMarkedFiles(SWEEP_PAGE);
			let removed = 0;
			for (let i = 0; i < files.length; i += SWEEP_BATCH) {
				const results = await Promise.allSettled(
					files.slice(i, i + SWEEP_BATCH).map(async (file) => {
						await storage.removeUpload(file.id, file.ext);
						await db.purgeFile({ id: file.id });
					}),
				);
				for (const result of results) {
					if (result.status === "fulfilled") {
						removed++;
					} else {
						logger.error(result.reason);
					}
				}

				await yieldToRequests();
			}

			if (files.length > 0) {
				logger.info(
					`DB Maintenance - Finished deleting ${removed} of ${files.length} marked uploads`,
				);
			}
		} catch (error) {
			if (
				!(
					error instanceof Error &&
					error.message.startsWith("DB > NOT IMPLEMENTED")
				)
			) {
				logger.error(error);
			}
		} finally {
			running = false;
		}
	};

	void sweep();
	const HOUR = 60 * 60 * 1000; // An hour, in milliseconds
	setInterval(sweep, HOUR).unref();
}
