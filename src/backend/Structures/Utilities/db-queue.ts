/**
 * @license
 *
 * Folderr is an open source image host. https://github.com/Folderr
 * Copyright (C) 2020 Folderr
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.

 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.

 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 */

import { EventEmitter } from "node:events";
import { setImmediate as yieldToRequests } from "node:timers/promises";
import * as Sentry from "@sentry/node";
import type { UploadManager } from "../../upload-managers/manager.js";
import type DB from "../Database/db-class.js";
import logger from "../logger.js";

// Upload records read from the database at a time
const PAGE_SIZE = 500;
// Files unlinked at once. Node's file thread pool (4 threads by default) is shared with
// serving uploads and argon2, so a big account must not fill it
const UNLINK_BATCH = 8;

/**
 * @classdesc Deletes users and everything they own, one user at a time, without starving requests.
 * Runs in the server's process, so it waits between batches to let requests through.
 *
 * Emits "stopped" whenever the queue empties or stops.
 */
export default class DbQueue extends EventEmitter {
	public onGoing: boolean;

	#pending: boolean;

	readonly #db: DB;

	readonly #storage: UploadManager;

	readonly #authScrub: (userId: string) => Promise<{ success: boolean }>;

	#stopping: boolean;

	constructor(
		db: DB,
		storage: UploadManager,
		accountScrub: (userId: string) => Promise<{ success: boolean }>,
	) {
		super();
		this.onGoing = false;
		this.#db = db;
		this.#stopping = false;
		this.#storage = storage;
		this.#pending = false;
		this.#authScrub = accountScrub;
	}

	/**
	 * @desc Queues all pending files for deletion. Once every file is gone any
	 * users pending deletions (w/no files) are removed from the database
	 * @returns false once the queue is shutting down
	 */
	add(): boolean {
		if (this.#stopping) {
			return false;
		}
		this.#pending = true;

		if (!this.onGoing) {
			void this.#run();
		}

		return true;
	}

	/**
	 * @desc Finishes the current batch and stops. Users not finished keep their account
	 * and remaining files, and need queueing again.
	 */
	async stop(): Promise<void> {
		this.#stopping = true;
		if (!this.onGoing) {
			return;
		}

		await new Promise((resolve) => {
			this.once("stopped", resolve);
		});
	}

	async #scrubUsers() {
		const users = await this.#db.findUsersMarkedForDeletion();
		for (const id of users) {
			try {
				await this.#db.scrubUser(id);
				const { success } = await this.#authScrub(id);
				if (!success)
					throw new Error(
						`Better Auth failed to scrub the user record for ${id}`,
					);
			} catch (error: unknown) {
				logger.error(error, "deletion queue user scrub failed");
				Sentry.withScope((scope) => {
					scope.setTag("failure", "deletion queue user scrub");
					scope.captureException(error);
				});
			}
		}
	}

	async #run(): Promise<void> {
		this.onGoing = true;
		while (this.#pending && !this.#stopping) {
			this.#pending = false;
			try {
				await this.#deleteFiles();
				await this.#scrubUsers();
			} catch (error: unknown) {
				// One user failing must never take the server down or stall the queue
				logger.error(`File Deleter: Could not finish deleting files`);
				logger.error(error);
				Sentry.withScope((scope) => {
					scope.setTag("failure", "deletion queue running");
					scope.captureException(error);
				});
			}
		}

		this.onGoing = false;
		this.emit("stopped");
	}

	async #deleteFiles() {
		while (!this.#stopping) {
			const files = await this.#db.listMarkedFiles(PAGE_SIZE);
			if (files.length === 0) {
				// Every file is gone from disk, we can probably purge users en-mass
				return;
			}

			const removed: string[] = [];
			let failed = 0;
			for (let i = 0; i < files.length; i += UNLINK_BATCH) {
				const batch = files.slice(i, i + UNLINK_BATCH);
				const results = await Promise.allSettled(
					batch.map(async (file) => {
						// Already gone from disk is as good as deleted; removeUpload ignores it
						await this.#storage.removeUpload(file.id, file.ext);
						return file.id;
					}),
				);
				for (const result of results) {
					if (result.status === "fulfilled") {
						removed.push(result.value);
					} else {
						failed++;
						logger.error(result.reason);
					}
				}

				await yieldToRequests();
			}

			await this.#db.purgeFilesByOwnIds(removed);
			// Those records and the account stay, so stop instead of reading the same files forever
			if (failed > 0) {
				throw new Error(
					`${failed} files could not be removed from disk`,
				);
			}
		}
	}
}
