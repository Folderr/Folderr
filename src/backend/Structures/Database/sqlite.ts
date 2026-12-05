import { type Client, LibsqlError } from "@libsql/client";
import {
	and,
	DrizzleQueryError,
	desc,
	eq,
	inArray,
	ne,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { join } from "path";
import process from "process";
import { WARNING_TITLE } from "../constants/notifications.js";
import logger from "../logger.js";
import type { SQLiteConnection } from "./connection.js";
import type {
	ContentCounts,
	FileFilter,
	Folderr,
	Link,
	LinkFilter,
	Notification,
	PageOptions,
	Profile,
	Statistics,
	Upload,
	User,
	UserFilter,
	UserWithCounts,
} from "./db-class";
import {
	DatabaseError,
	DBClass,
	DBConflictError,
	FolderrNotSetupError,
	normalizeInput,
} from "./db-class.js";
import * as auth from "./Schemas/SQLite/auth.js";
import * as schema from "./Schemas/SQLite/sqlite.js";

const { relations: _relations, ...tables } = schema;

function isDuplicateConstraintError(error: unknown): boolean {
	const cause = error instanceof DrizzleQueryError ? error.cause : error;
	return (
		cause instanceof LibsqlError &&
		(cause.extendedCode === "SQLITE_CONSTRAINT_UNIQUE" ||
			cause.extendedCode === "SQLITE_CONSTRAINT_PRIMARYKEY")
	);
}

/**
 * A users filter for relational queries (`db.query.owners`). `deleting` checks whether the
 * account has asked to be deleted; Drizzle throws on undefined values, so only set what's given
 */
function userWhere(filter: UserFilter) {
	const where: {
		id?: string;
		username?: string;
		email?: string;
		role?: string;
		deletionRequestedAt?: { isNull: true } | { isNotNull: true };
	} = {};
	if (filter.deleting !== undefined)
		where.deletionRequestedAt = filter.deleting
			? { isNotNull: true }
			: { isNull: true };

	if ("id" in filter) where.id = filter.id;
	else if ("username" in filter)
		where.username = normalizeInput(filter.username);
	else if ("email" in filter) where.email = normalizeInput(filter.email);
	else where.role = filter.role;
	return where;
}

/**
 * SQL's version of a page, for relational queries (`db.query.<table>.findMany`).
 * A page with one cursor pointing against its order (only `after` newest first, only `before`
 * oldest first) is read outward from the cursor and then reversed, so it doesn't jump to the
 * far end of the list. Spread `where` next to your own filters: `where: { owner, ...page.where }`
 */
function toSQLPage(page: PageOptions) {
	// Drizzle throws on an undefined filter value, so only set the bounds that exist
	const createdAt: { lt?: Date; gt?: Date } = {};
	if (page.before) createdAt.lt = page.before;
	if (page.after) createdAt.gt = page.after;
	const reverse = Boolean(
		page.ascending
			? page.before && !page.after
			: page.after && !page.before,
	);
	const ascending = reverse ? !page.ascending : Boolean(page.ascending);
	return {
		where: page.before || page.after ? { createdAt } : {},
		orderBy: { createdAt: ascending ? "asc" : "desc" } as const,
		limit: page.limit,
		reverse,
	};
}

/** A link is always matched by its ID; `owner` narrows it to that user's own link */
function linkWhere(filter: LinkFilter): SQL | undefined {
	return and(
		eq(tables.links.id, filter.id),
		filter.owner ? eq(tables.links.owner, filter.owner) : undefined,
	);
}

/**
 * An upload is always matched by its ID; `owner` and `ext` narrow it.
 * An empty `ext` still counts: it means the file has no extension, so `abc` doesn't match `abc.png`
 */
function fileWhere(filter: FileFilter): SQL | undefined {
	return and(
		eq(tables.files.id, filter.id),
		filter.owner ? eq(tables.files.owner, filter.owner) : undefined,
		filter.ext !== undefined ? eq(tables.files.ext, filter.ext) : undefined,
		filter.markedForDeletion !== undefined
			? eq(tables.files.markedForDeletion, filter.markedForDeletion)
			: undefined,
	);
}

export default class SQLiteDB extends DBClass {
	readonly #client: Client;
	readonly #url: string;
	readonly #db: SQLiteConnection["db"];

	/** The connection is already open (see connection.ts); init() migrates and checks it */
	constructor(connection: SQLiteConnection) {
		super();
		this.#client = connection.client;
		this.#url = connection.url;
		this.#db = connection.db;
		this.status = "offline";
	}

	async init(): Promise<void> {
		try {
			if (this.#url.startsWith("file:")) {
				// journal_mode is stored in the file, so every connection gets it. synchronous = FULL and
				// foreign_keys = ON are already the defaults; they're set here to say they're relied on.
				// WAL lets reads run during a write. FULL flushes every commit to disk (about 2ms each),
				// so a power cut can't lose one
				await this.#client.executeMultiple(`
					PRAGMA journal_mode = WAL;
					PRAGMA synchronous = FULL;
					PRAGMA foreign_keys = ON;
				`);
			}
			// Run migrations
			const migrationsFolder =
				process.env.NODE_ENV === "production"
					? "dist/drizzle/sqlite"
					: "drizzle/sqlite";
			await migrate(this.#db, {
				migrationsFolder: join(process.cwd(), migrationsFolder),
			});
			// Pre-flight: Ensure Folderr is setup
			// Not relevant to setup mode
			if (!process.env.setup) {
				await this.fetchFolderr(); // Should be moved outside of engine
			}
			this.status = "ok";
		} catch (error: unknown) {
			this.status = "offline";
			if (error instanceof FolderrNotSetupError) {
				// Folderr isn't setup
				logger.error(
					"[FATAL - DB] Folderr Database not configured\nFolderr will terminate",
				);
				process.exit(1);
			}
			// Not quite sure what happened, lets send that error in case anyone wants to make a github issue about it.
			logger.error(
				"[FATAL - DB] SQLite Database Error\nFolderr is unable to work without a database!\nFolderr will terminate",
			);
			logger.error(error);
			process.exit(1);
		}
	}

	async fetchFolderr(): Promise<Folderr> {
		const [folderr] = await this.#db
			.select()
			.from(tables.folderr)
			.where(eq(tables.folderr.id, 1))
			.limit(1);
		if (!folderr) throw new FolderrNotSetupError();
		return folderr;
	}

	/**
	 * Creates (and only creates) the Folderr object. Not to be used for updating
	 *
	 * @param {Buffer} publicKeyJWT The public key for JWT signing
	 * @returns {Folderr} Returns the new Folderr object
	 */
	async createFolderr(publicKeyJWT: Buffer): Promise<Folderr> {
		try {
			const [fldrr] = await this.#db
				.insert(tables.folderr)
				.values({ publicKeyJWT, id: 1 })
				.returning();
			return fldrr;
		} catch (error: unknown) {
			if (isDuplicateConstraintError(error)) {
				throw new DBConflictError(
					"Folderr already setup, please update instead",
					{ cause: error },
				);
			}
			throw new DatabaseError(
				"Unexpected error occurred while creating Folderr entry",
				{ cause: error },
			);
		}
	}

	async statistics(): Promise<Statistics> {
		const [users, files, links, bannedEmails, filesMarkedForDeletion] =
			await Promise.all([
				this.#db.$count(auth.users),
				this.#db.$count(
					tables.files,
					eq(tables.files.markedForDeletion, false),
				),
				this.#db.$count(tables.links),
				this.#db.$count(auth.users, eq(auth.users.banned, true)),
				this.#db.$count(
					tables.files,
					eq(tables.files.markedForDeletion, true),
				),
			]);
		return {
			users,
			files,
			links,
			bannedEmails,
			whitelistedEmails: 0,
			filesMarkedForDeletion,
		};
	}

	/* --- USER RELATED METHODS --- */
	async countContent(userId: string): Promise<ContentCounts> {
		const [files, links] = await Promise.all([
			this.#db.$count(
				tables.files,
				and(
					eq(tables.files.owner, userId),
					eq(tables.files.markedForDeletion, false),
				),
			),
			this.#db.$count(tables.links, eq(tables.links.owner, userId)),
		]);
		return { files, links };
	}

	async findUser(filter: UserFilter): Promise<User | undefined> {
		return this.#db.query.owners.findFirst({ where: userWhere(filter) });
	}

	async findUsersMarkedForDeletion(): Promise<User["id"][]> {
		const rows = await this.#db.query.owners.findMany({
			where: {
				deletionRequestedAt: {
					isNotNull: true,
				},
				files: false,
			},
		});

		return rows.map((user) => user.id);
	}

	async listUsers(
		page: PageOptions,
		filter?: { approved?: boolean },
	): Promise<UserWithCounts[]> {
		const { where, orderBy, limit, reverse } = toSQLPage(page);
		const rows = await this.#db.query.owners.findMany({
			where:
				filter?.approved === undefined
					? where
					: { ...where, approved: filter.approved },
			orderBy,
			limit,
			extras: {
				files: (users: typeof auth.users) =>
					this.#db.$count(
						tables.files,
						and(
							eq(tables.files.owner, users.id),
							eq(tables.files.markedForDeletion, false),
						),
					),
				filesMarkedForDeletion: (users: typeof auth.users) =>
					this.#db.$count(
						tables.files,
						and(
							eq(tables.files.owner, users.id),
							eq(tables.files.markedForDeletion, true),
						),
					),
				links: (users: typeof auth.users) =>
					this.#db.$count(
						tables.links,
						eq(tables.links.owner, users.id),
					),
			},
		});
		return reverse ? rows.reverse() : rows;
	}

	async findProfile(userId: string): Promise<Profile> {
		const row = await this.#db.query.owners.findFirst({
			where: { id: userId },
			columns: { id: true },
			with: {
				notifications: {
					columns: {
						id: true,
						title: true,
						content: true,
						createdAt: true,
					},
				},
				cURLs: { columns: { domain: true } },
				privacy: { columns: { dataCollection: true } },
			},
		});
		return {
			// No privacy row means the user never opted in
			privacy: { dataCollection: row?.privacy?.dataCollection ?? false },
			notifications: row?.notifications ?? [],
			cURLs: row?.cURLs.map((d) => d.domain) ?? [],
		};
	}

	async updatePrivacy(
		userId: string,
		dataCollection: boolean,
	): Promise<void> {
		// Upsert: there's no row until the user's first choice
		await this.#db
			.insert(tables.userPrivacyChoices)
			.values({ userId, dataCollection })
			.onConflictDoUpdate({
				target: tables.userPrivacyChoices.userId,
				// $onUpdate doesn't run on an upsert's update, so set it here
				set: { dataCollection, updatedAt: new Date() },
			});
	}

	async markFilesForDeletion(userId: string): Promise<number> {
		const marked = await this.#db
			.update(tables.files)
			.set({ markedForDeletion: true })
			.where(
				and(
					eq(tables.files.owner, userId),
					eq(tables.files.markedForDeletion, false),
				),
			)
			.returning({ id: tables.files.id });
		return marked.length;
	}

	async scrubUser(id: string): Promise<boolean> {
		return this.#db.transaction(async (tx) => {
			// Zero the deleted rows instead of leaving them in the file. Set on this transaction's
			// connection, since a pragma only reaches the connection it runs on
			await tx.run(sql`PRAGMA secure_delete = ON`);
			const [user] = await tx
				.select({ email: auth.users.email })
				.from(auth.users)
				.where(eq(auth.users.id, id));
			if (!user) return false;

			await tx.delete(auth.sessions).where(eq(auth.sessions.userId, id));
			await tx.delete(auth.accounts).where(eq(auth.accounts.userId, id));
			await tx
				.delete(auth.apikeys)
				.where(eq(auth.apikeys.referenceId, id));
			// Better Auth stores the user's ID as the value of reset-password and delete-account
			// tokens; some plugins key theirs by the email address instead
			await tx
				.delete(auth.verifications)
				.where(
					or(
						eq(auth.verifications.value, id),
						eq(auth.verifications.identifier, user.email),
					),
				);
			await tx.delete(tables.links).where(eq(tables.links.owner, id));
			await tx
				.delete(tables.userNotifications)
				.where(eq(tables.userNotifications.userId, id));
			await tx
				.delete(tables.customDomains)
				.where(eq(tables.customDomains.userId, id));
			await tx
				.delete(tables.userPrivacyChoices)
				.where(eq(tables.userPrivacyChoices.userId, id));

			// The row stays as a tombstone: uploads reference it, and it frees the email and username
			await tx
				.update(auth.users)
				.set({
					email: `deleted+${id}@deleted.invalid`,
					name: "Deleted user",
					username: null,
					displayUsername: null,
					image: null,
					emailVerified: false,
					banned: true,
					banReason: "This account is deleted",
					banExpires: null,
					deletionRequestedAt: null,
				})
				.where(eq(auth.users.id, id));
			return true;
		});
	}

	async addNotification(
		userId: string,
		notification: Pick<Notification, "id" | "title" | "content">,
	): Promise<boolean | undefined> {
		const notificationRow = await this.#db
			.insert(tables.userNotifications)
			.values({ ...notification, userId })
			.returning();
		return notificationRow.length > 0;
	}

	async removeNotification(
		userId: string,
		id: string,
	): Promise<boolean | undefined> {
		const notification = await this.#db
			.delete(tables.userNotifications)
			.where(
				and(
					eq(tables.userNotifications.id, id),
					eq(tables.userNotifications.userId, userId),
				),
			)
			.returning();
		return notification.length > 0;
	}

	async clearNotifications(userId: string): Promise<boolean | undefined> {
		const deleted = await this.#db
			.delete(tables.userNotifications)
			.where(
				and(
					eq(tables.userNotifications.userId, userId),
					ne(tables.userNotifications.title, WARNING_TITLE),
				),
			)
			.returning({ id: tables.userNotifications.id });
		return deleted.length > 0;
	}

	/* --- MIRROR RELATED METHODS --- */

	async addMirror(userId: string, url: string): Promise<boolean> {
		// A mirror belongs to one user, so re-adding your own or adding someone else's changes nothing
		const added = await this.#db
			.insert(tables.customDomains)
			.values({ domain: url, userId })
			.onConflictDoNothing({ target: tables.customDomains.domain })
			.returning({ domain: tables.customDomains.domain });
		return added.length > 0;
	}

	async removeMirror(userId: string, url: string): Promise<boolean> {
		const removed = await this.#db
			.delete(tables.customDomains)
			.where(
				and(
					eq(tables.customDomains.domain, url),
					eq(tables.customDomains.userId, userId),
				),
			)
			.returning({ domain: tables.customDomains.domain });
		return removed.length > 0;
	}

	async listMirrors(userId: string): Promise<string[]> {
		const rows = await this.#db
			.select({ domain: tables.customDomains.domain })
			.from(tables.customDomains)
			.where(eq(tables.customDomains.userId, userId));
		return rows.map((row) => row.domain);
	}

	/* --- FILE RELATED METHODS --- */
	async findFile(filter: FileFilter): Promise<Upload | undefined> {
		const [file] = await this.#db
			.select()
			.from(tables.files)
			.where(fileWhere(filter));
		return file;
	}

	async listFiles(
		owner: string,
		page: PageOptions,
		includeMarked?: boolean,
	): Promise<Upload[]> {
		const { where, orderBy, limit, reverse } = toSQLPage(page);
		const rows = await this.#db.query.files.findMany({
			where: {
				owner,
				...(includeMarked ? {} : { markedForDeletion: false }),
				...where,
			},
			orderBy,
			limit,
		});

		return reverse ? rows.reverse() : rows;
	}

	async makeFile(
		id: string,
		owner: string,
		fields: { contentType: string; ext: string },
	): Promise<Upload> {
		const [file] = await this.#db
			.insert(tables.files)
			.values({
				id,
				owner,
				contentType: fields.contentType,
				ext: fields.ext,
			})
			.returning();
		return file;
	}

	async findFileAndMarkDeleted(
		filter: FileFilter,
	): Promise<Upload | undefined> {
		const [file] = await this.#db
			.update(tables.files)
			.set({ markedForDeletion: true })
			.where(fileWhere(filter))
			.returning();
		return file;
	}

	async listMarkedFiles(limit: number): Promise<Upload[]> {
		return this.#db
			.select()
			.from(tables.files)
			.where(eq(tables.files.markedForDeletion, true))
			.limit(limit);
	}

	async purgeFile(filter: FileFilter): Promise<boolean> {
		// The guard goes last so a caller's filter can't override it
		const file = await this.#db
			.delete(tables.files)
			.where(fileWhere({ ...filter, markedForDeletion: true }))
			.returning({ id: tables.files.id });
		return file.length === 1;
	}

	async purgeFilesByIds(owner: string, ids: string[]): Promise<number> {
		if (ids.length === 0) return 0;
		const files = await this.#db
			.delete(tables.files)
			.where(
				and(
					eq(tables.files.owner, owner),
					inArray(tables.files.id, ids),
				),
			)
			.returning({
				id: tables.files.id,
			});
		return files.length;
	}

	async purgeFilesByOwnIds(ids: string[]): Promise<
		{
			owner: string;
			id: string;
		}[]
	> {
		const files = await this.#db
			.delete(tables.files)
			.where(inArray(tables.files.id, ids))
			.returning({
				id: tables.files.id,
				owner: tables.files.owner,
			});
		return files;
	}

	/* --- LINK RELATED METHODS --- */
	async findLink(filter: LinkFilter): Promise<Link | undefined> {
		const [link] = await this.#db
			.select()
			.from(tables.links)
			.where(linkWhere(filter));
		return link;
	}

	async findAndDeleteLink(filter: LinkFilter): Promise<Link | undefined> {
		const [link] = await this.#db
			.delete(tables.links)
			.where(linkWhere(filter))
			.returning();
		return link;
	}

	async listLinks(owner: string, page: PageOptions): Promise<Link[]> {
		const { where, orderBy, reverse, limit } = toSQLPage(page);
		const links = await this.#db.query.links.findMany({
			where: {
				...where,
				owner,
			},
			orderBy,
			limit,
		});

		return reverse ? links.reverse() : links;
	}

	async makeLink(id: string, owner: string, link: string): Promise<Link> {
		const [newLink] = await this.#db
			.insert(tables.links)
			.values({ id, owner, link })
			.returning();
		return newLink;
	}

	async purgeLink(filter: LinkFilter): Promise<boolean> {
		return Boolean(await this.findAndDeleteLink(filter));
	}

	/* --- ADMIN RELATED METHODS --- */
	async makeAdminNotify(
		id: string,
		content: string,
		title: string,
	): Promise<Notification> {
		const [notification] = await this.#db
			.insert(tables.adminNotifications)
			.values({ id, content, title })
			.returning();
		return notification;
	}

	async findAdminNotify(id: string): Promise<Notification | undefined> {
		const [notification] = await this.#db
			.select()
			.from(tables.adminNotifications)
			.where(eq(tables.adminNotifications.id, id));
		return notification;
	}

	async listAdminNotifies(): Promise<Notification[]> {
		const notifications = await this.#db
			.select()
			.from(tables.adminNotifications)
			.orderBy(desc(tables.adminNotifications.createdAt));
		return notifications;
	}

	async purgeAdminNotify(id: string): Promise<boolean> {
		const notification = await this.#db
			.delete(tables.adminNotifications)
			.where(eq(tables.adminNotifications.id, id))
			.returning();
		return notification.length === 1;
	}

	/* --- DATABASE RELATED METHODS --- */
	async shutdown(): Promise<void> {
		await this.#client.execute("PRAGMA optimize");
		return this.#client.close(); // Closes the client. Should be done after http server end
	}
}
