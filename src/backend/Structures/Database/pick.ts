import type { Connection } from "./connection.js";
import type { DBClass } from "./db-class.js";
import SQLiteDB from "./sqlite.js";

/** The engine for a connection; connect() has already decided which database it is */
export default function pickdb(connection: Connection): DBClass {
	switch (connection.engine) {
		case "sqlite":
			return new SQLiteDB(connection);
	}
}
