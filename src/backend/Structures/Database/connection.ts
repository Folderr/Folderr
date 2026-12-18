/**
 * Building a database connection, apart from starting it.
 *
 * Everything here is synchronous, so a connection exists as soon as a module asks for one.
 * Better Auth's CLI needs that: it imports the auth file and never runs Folderr's startup.
 * Migrations, PRAGMAs and the setup check stay in the engine's init().
 */

import {
	type Client,
	createClient,
	type InStatement,
	type Transaction,
	type TransactionMode,
} from "@libsql/client";
import * as Sentry from "@sentry/node";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import type { Config } from "../../handlers/config-handler.js";
import logger from "../logger.js";
import { Mutex } from "../Utilities/lock.js";
import { DatabaseError } from "./db-class.js";
import { authRelations } from "./Schemas/SQLite/auth.js";
import { relations as folderrRelations } from "./Schemas/SQLite/sqlite.js";

const sqliteRelations = { ...folderrRelations, ...authRelations };

export type SQLiteConnection = {
	engine: "sqlite";
	/** The URL it was opened with; init() only sets the file PRAGMAs for `file:` databases */
	url: string;
	client: Client;
	db: LibSQLDatabase<typeof sqliteRelations>;
};

/** A connection to whichever database the config names. A union once there's more than SQLite */
export type Connection = SQLiteConnection;

/**
 * The folder a `file:` database lives in, or undefined for in-memory and remote databases.
 * Relative paths (`file:./db/folderr.sqlite`) resolve from the working directory, like libSQL does.
 * Absolute ones can be plain (`file:/var/lib/folderr.sqlite`, `file:C:/Folderr/folderr.sqlite`)
 * or full file URLs (`file:///var/lib/folderr.sqlite`)
 */
function databaseFolder(url: string): string | undefined {
	if (!url.startsWith("file:")) return undefined;
	const path = url.slice("file:".length).split("?")[0];
	if (path === "" || path === ":memory:") return undefined;
	const file = path.startsWith("//")
		? fileURLToPath(`file:${path}`)
		: resolve(path);
	return dirname(file);
}

function connectSQLite(config: Config["db"]): SQLiteConnection {
	const { url, authToken } = config;
	// SQLite creates the database file, but not the folder it goes in. Synchronous, because
	// callers like Better Auth's CLI never reach init()
	const folder = databaseFolder(url);
	if (folder) {
		mkdirSync(folder, { recursive: true });
	}

	// Normally we would want a pooled connection but this causes issues with the mixing of Better Auth and Folderr's code
	// The proxied client is simply the client with a mutex lock on transactions so nothing can be done out of sync
	// and cause a deadlock
	const raw = createClient({
		url,
		authToken,
		timeout: 10_000,
		concurrency: 1,
	});
	const createProxiedClient = () => {
		const mutex = new Mutex({
			warnAfterMs: 1000,
			onSlowHold: (hold) => {
				const held = Math.round(hold.heldMs / 10) / 100;
				const waited = Math.round(hold.waitedMs / 10) / 100;
				if (
					hold.phase === "released" &&
					!hold.label.startsWith("migrate")
				) {
					logger.warn(
						`Slow transaction on database lock ${hold.label} - Time taken ${held}s - Time waited ${waited}s`,
					);
				}

				if (hold.phase === "held" && hold.critical) {
					logger.error(
						`Folderr is running an incredibly long database lock ${hold.label} - Held for ${held}s - Requests are likely being dropped\nRecommendation: Investigate the database, server, and check for issues at github.com/Folderr/Folderr, if no issues are found create one`,
					);
					Sentry.captureMessage(
						`Folderr is running an incredibly long running database lock; Requests are being dropped\nRecommendation: Investigate the database, server, and check for issues at github.com/Folderr/Folderr, if no issues are found create one`,
						{
							level: "fatal",
							extra: {
								critical: true,
								heldSeconds: held,
								waitedSeconds: waited,
								label: hold.label,
							},
						},
					);
				} else if (hold.phase === "held") {
					logger.warn(
						`Folderr has a long running database lock ${hold.label} - Held for ${held}s - Requests may be being dropped\nRecommendation: Investigate the database and your server`,
					);
					Sentry.captureMessage(
						"Folderr has a long running database lock - Requests may be being dropped\nRecommendation: Investigate the database and your server",
						{
							level: "warning",
							extra: {
								critical: false,
								heldSeconds: held,
								waitedSeconds: waited,
								label: hold.label,
							},
						},
					);
				}
			},
		});
		// What a slow-hold report names: the start of the SQL, without its arguments
		const describe = (statement: InStatement | string) => {
			const sql =
				typeof statement === "string" ? statement : statement.sql;
			return sql.replace(/\s+/g, " ").trim().slice(0, 80);
		};

		const batch = (statements: InStatement[], mode?: TransactionMode) => {
			return mutex.exclusiveRun(() => {
				return raw.batch(statements, mode);
			}, `batch(${statements.length})`);
		};

		const execute = async (
			statement: InStatement | string,
			args?: string[],
		) => {
			return mutex.exclusiveRun(() => {
				if (typeof statement === "string")
					return raw.execute(statement, args);
				return raw.execute(statement);
			}, describe(statement));
		};

		const executeMultiple = async (statements: string) => {
			return mutex.exclusiveRun(() => {
				return raw.executeMultiple(statements);
			}, describe(statements));
		};

		const transaction = async (mode?: TransactionMode) => {
			const release = await mutex.lock(
				`transaction(${mode ?? "deferred"})`,
			);
			let tx: Transaction;
			try {
				tx = await raw.transaction(mode);
			} catch (error: unknown) {
				release();
				throw error;
			}

			let released = false;
			const done = () => {
				if (!released) {
					released = true;
					release();
				}
			};

			return new Proxy(tx, {
				get(target, key, receiver) {
					const val = Reflect.get(target, key, receiver);
					if (
						typeof key === "string" &&
						["commit", "rollback"].includes(key)
					) {
						return async () => {
							try {
								return await val.call(target);
							} finally {
								done();
							}
						};
					}
					if (key === "close") {
						return () => {
							try {
								return val.call(target);
							} finally {
								done();
							}
						};
					}

					if (typeof val === "function") return val.bind(target);
					return val;
				},
			});
		};

		const migrate = async (statements: InStatement[]) => {
			return mutex.exclusiveRun(() => {
				return raw.migrate(statements);
			}, `migrate(${statements.length})`);
		};

		const protectedActions = {
			migrate,
			transaction,
			execute,
			executeMultiple,
			batch,
		};
		return new Proxy(raw, {
			get(target, key, receiver) {
				if (key in protectedActions)
					return protectedActions[
						key as keyof typeof protectedActions
					];
				return Reflect.get(target, key, receiver);
			},
		});
	};
	const clientWithLock = createProxiedClient();
	return {
		engine: "sqlite",
		url,
		client: clientWithLock,
		db: drizzle({ client: clientWithLock, relations: sqliteRelations }),
	};
}

const SQLITE_URL = /^(file:|libsql:\/\/|https?:\/\/|wss?:\/\/)/;

/** Connects to the database the config names. Nothing is migrated or checked until init() */
export function connect(config: Config["db"]): Connection {
	if (/^file::memory:/.test(config.url) && process.env.NODE_ENV !== "test") {
		throw new DatabaseError("In-memory databases only allowed in tests");
	}
	if (SQLITE_URL.test(config.url)) return connectSQLite(config);
	throw new DatabaseError(
		"Unsupported database. Use SQLite with a `file:` URI, e.g. file:./folderr.db",
	);
}
