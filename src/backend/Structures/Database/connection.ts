/**
 * Building a database connection, apart from starting it.
 *
 * Everything here is synchronous, so a connection exists as soon as a module asks for one.
 * Better Auth's CLI needs that: it imports the auth file and never runs Folderr's startup.
 * Migrations, PRAGMAs and the setup check stay in the engine's init().
 */

import { type Client, createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import type { Config } from "../../handlers/config-handler.js";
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

	// The client keeps a pool of connections, and a pragma only reaches the connection it ran on,
	// so the busy timeout goes through the client: it applies to every connection, and waits up
	// to 10s for a lock instead of failing with SQLITE_BUSY
	const client = createClient({ url, authToken, timeout: 10_000 });
	return {
		engine: "sqlite",
		url,
		client,
		db: drizzle({ client, relations: sqliteRelations }),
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
