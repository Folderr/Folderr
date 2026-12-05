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

import { FolderrError, type FolderrErrorOptions } from "../folderr-error.js";
import type { FoldCodesI } from "../Utilities/fold-codes.js";
import codes from "../Utilities/status-codes.js";
import type { users as authUsers } from "./Schemas/SQLite/auth.js";

export interface Folderr {
	publicKeyJWT: Buffer;
}

export interface Notification {
	id: string;
	title: string;
	content: string;
	createdAt: Date;
}

/**
 * A user as Better Auth stores it. Better Auth owns the row: Folderr reads it, and writes go
 * through Better Auth (auth.api, or its internalAdapter) so its hooks and session revocation run
 */
export type User = typeof authUsers.$inferSelect;

/** Folderr's own data about a user, kept apart from Better Auth's row */
export interface Profile {
	privacy: { dataCollection: boolean };
	notifications: Notification[];
	cURLs: string[];
}

/** How many uploads and short links a user has. Counted when asked for, never stored */
export interface ContentCounts {
	files: number;
	links: number;
}

/** A user with their content counts, as the admin user list shows them */
export type UserWithCounts = User &
	ContentCounts & {
		/** Uploads waiting to be removed from disk, not counted in files */
		filesMarkedForDeletion: number;
	};

export interface Link {
	link: string;
	owner: string;
	id: string;
	createdAt: Date;
}

export interface Statistics {
	users: number;
	files: number;
	links: number;
	/** Banned users. Named for the old email bans so the statistics route keeps its shape */
	bannedEmails: number;
	whitelistedEmails: number;
	filesMarkedForDeletion: number;
}

export interface Upload {
	id: string;
	owner: string;
	createdAt: Date;
	/** What the file really is, worked out at upload */
	contentType: string;
	/** The extension it's stored and linked under; empty when it has none */
	ext: string;
	/** Whether or not the file is set to be deleted */
	markedForDeletion: boolean;
}

/**
 * The ways a user can be looked up. Emails and usernames match without regard to letter case.
 * deleting narrows any of them: false skips accounts being deleted, true finds only those
 */
export type UserFilter = (
	| { id: string }
	| { username: string }
	| { email: string }
	| { role: string }
) & { deleting?: boolean };

/**
 * One page of a list, by creation time. Newest first unless ascending.
 * before and after are exclusive; with only after, the page is the items just after it
 */
export interface PageOptions {
	before?: Date;
	after?: Date;
	limit: number;
	ascending?: boolean;
}

/** An upload is always found by its ID; owner and ext narrow it, e.g. to a user's own file */
export type FileFilter = {
	id: string;
	owner?: string;
	ext?: string;
	markedForDeletion?: boolean;
};

/** A short link is always found by its ID; owner narrows it to a user's own link */
export type LinkFilter = { id: string; owner?: string };

export class DatabaseError extends FolderrError {
	constructor(message: string, options?: FolderrErrorOptions) {
		super(message, options);
		this.name = "DatabaseError";
	}
}

export class FolderrNotSetupError extends DatabaseError {
	constructor() {
		super("Folderr DB entry not found, Folderr DB entry is required.");
		this.name = "FolderrNotSetupError";
	}
}

export class DBConflictError extends DatabaseError {
	constructor(
		message: string,
		options?: { cause?: unknown; foldCode?: keyof FoldCodesI },
	) {
		super(message, {
			...options,
			statusCode: codes.conflict,
			code: "DB_CONFLICT_ERROR",
		});
		this.name = "DBConflictError";
	}
}

export function normalizeInput(input: string): string {
	return input.trim().toLowerCase();
}

/**
 * @classdesc Base class for all Database handlers to extend
 */
export abstract class DBClass {
	public status!: string;
	constructor() {
		if (this.constructor.name === "DBClass") {
			throw new Error(
				"DBClass is abstract! You may not use it directly!",
			);
		}
	}

	/** Migrates and checks the connection the engine was built with */
	async init(): Promise<void> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method init is not implemented!",
		);
	}

	/* ---- FOLDERR RELATED METHODS ---- */
	async createFolderr(publicKeyJWT: Buffer): Promise<Folderr> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method createFolderr is not implemented!",
		);
	}

	/**
	 * @desc The instance's settings. There's only ever one
	 */
	async fetchFolderr(): Promise<Folderr> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method fetchFolderr is not implemented!",
		);
	}

	async statistics(): Promise<Statistics> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method statistics is not implemented!",
		);
	}

	/* ---- USER RELATED METHODS ---- */

	async findUser(filter: UserFilter): Promise<User | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findUser is not implemented!",
		);
	}

	async findUsersMarkedForDeletion(): Promise<User["id"][]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findUsersMarkedForDeletion is not implemented!",
		);
	}

	/**
	 * @desc One page of accounts by creation time, with each one's content counts.
	 * approved: false lists the signups waiting for an admin
	 */
	async listUsers(
		page: PageOptions,
		filter?: { approved?: boolean },
	): Promise<UserWithCounts[]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method listUsers is not implemented!",
		);
	}

	/**
	 * @desc Folderr's own data about a user: privacy choices, notifications and mirrors
	 */
	async findProfile(userId: string): Promise<Profile> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findProfile is not implemented!",
		);
	}

	async updatePrivacy(
		userId: string,
		dataCollection: boolean,
	): Promise<void> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method updatePrivacy is not implemented!",
		);
	}

	/**
	 * @desc Marks every upload of a user for deletion, for the deletion queue to remove
	 * @returns How many uploads were marked
	 */
	async markFilesForDeletion(userId: string): Promise<number> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method markFilesForDeletion is not implemented!",
		);
	}

	/**
	 * @desc The last step of deleting an account, once its uploads are gone. Removes the user's
	 * sign-ins, API keys and Folderr data, and leaves a tombstone row that holds nothing personal
	 * @returns Whether there was a user to scrub
	 */
	async scrubUser(id: string): Promise<boolean> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method scrubUser is not implemented!",
		);
	}

	/**
	 * @desc How many uploads and short links a user has. Kept out of findUser, which runs on
	 * every authenticated request, so only the routes that show these pay for counting them
	 */
	async countContent(userId: string): Promise<ContentCounts> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method countContent is not implemented!",
		);
	}

	async addNotification(
		userID: string,
		notification: Pick<Notification, "id" | "title" | "content">,
	): Promise<boolean | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method addNotification is not implemented!",
		);
	}

	async removeNotification(
		userID: string,
		id: string,
	): Promise<boolean | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method removeNotification is not implemented!",
		);
	}

	async clearNotifications(userID: string): Promise<boolean | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method clearNotifications is not implemented!",
		);
	}

	addMirror(userID: string, url: string): Promise<boolean | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method addMirror is not implemented!",
		);
	}

	removeMirror(userID: string, url: string): Promise<boolean | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method removeMirror is not implemented!",
		);
	}

	/**
	 * @desc A user's mirror domains, for the routes that build links
	 */
	async listMirrors(userId: string): Promise<string[]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method listMirrors is not implemented!",
		);
	}

	/* ---- FILE RELATED METHODS ---- */

	async findFile(filter: FileFilter): Promise<Upload | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findFile is not implemented!",
		);
	}

	/**
	 * @desc Marks an upload for deletion, hiding it from its owner and from being served.
	 * Pass markedForDeletion: false in the filter to claim it: only one caller gets it back
	 * @returns The marked upload, or undefined if nothing matched
	 */
	async findFileAndMarkDeleted(
		filter: FileFilter,
	): Promise<Upload | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findFileAndMarkDeleted is not implemented!",
		);
	}

	/**
	 * @desc Uploads marked for deletion whose account isn't being deleted (or is gone), for the sweep to finish
	 */
	async listMarkedFiles(limit: number): Promise<Upload[]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method listMarkedFiles is not implemented!",
		);
	}

	/**
	 * @desc One page of a user's uploads by upload time
	 */
	async listFiles(
		owner: string,
		page: PageOptions,
		includeMarked?: boolean,
	): Promise<Upload[]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method listFiles is not implemented!",
		);
	}

	async makeFile(
		id: string,
		owner: string,
		fields: { contentType: string; ext: string },
	): Promise<Upload> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method makeFile is not implemented!",
		);
	}

	/**
	 * Deletes an upload's record, only if it's marked for deletion. Never touches the disk:
	 * use Utils.purgeFileAtomically to delete an upload, or db.purgeFilesByIds en masse
	 * @param filter What file to remove
	 * @returns Whether or not the file was deleted
	 */
	async purgeFile(filter: FileFilter): Promise<boolean> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method purgeFile is not implemented!",
		);
	}

	/**
	 * Deletes the records of these uploads, but only the ones that belong to owner.
	 * The files on disk are the caller's job (see the deletion queue)
	 * @returns How many records were deleted
	 */
	async purgeFilesByIds(owner: string, ids: string[]): Promise<number> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method purgeFilesByIds is not implemented!",
		);
	}

	abstract purgeFilesByOwnIds(
		ids: string[],
	): Promise<{ owner: string; id: string }[]>;

	/* ---- LINK (shortened URLs) RELATED METHODS ---- */
	async findLink(filter: LinkFilter): Promise<Link | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findLink is not implemented!",
		);
	}

	/**
	 * @desc One page of a user's short links by creation time
	 */
	async listLinks(owner: string, page: PageOptions): Promise<Link[]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method listLinks is not implemented!",
		);
	}

	async findAndDeleteLink(filter: LinkFilter): Promise<Link | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findAndDeleteLink is not implemented!",
		);
	}

	async makeLink(
		id: string,
		owner: string,
		link: string,
	): Promise<Link | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method makeFile is not implemented!",
		);
	}

	async purgeLink(filter: LinkFilter): Promise<boolean> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method purgeLink is not implemented!",
		);
	}

	/* ---- ADMIN RELATED METHODS ---- */
	async makeAdminNotify(
		id: string,
		content: string,
		title: string,
	): Promise<Notification> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method makeAdminNotify is not implemented!",
		);
	}

	async findAdminNotify(id: string): Promise<Notification | undefined> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method findAdminNotify is not implemented!",
		);
	}

	/**
	 * @desc Every admin notification, newest first
	 */
	async listAdminNotifies(): Promise<Notification[]> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method listAdminNotifies is not implemented!",
		);
	}

	async purgeAdminNotify(id: string): Promise<boolean> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method purgeAdminNotify is not implemented!",
		);
	}

	/* ---- DB RELATED METHODS ---- */

	/**
	 * @description Shuts down the database
	 */
	async shutdown(): Promise<void> {
		throw new Error(
			"DB > NOT IMPLEMENTED - Method purgeAdminNotify is not implemented!",
		);
	}
}

export default DBClass;
