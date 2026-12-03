import * as Sentry from "@sentry/node";
import process from "process"; // Shut.
import Core from "../Structures/core.js";
import {
	markedFileSweeper,
	tokenPurger,
} from "../Structures/Utilities/periodic.js";
import { queuePendingDeletions } from "../Structures/Utilities/startup.js";

export async function startFolderr(): Promise<void> {
	console.time("Startup");
	const core = new Core();
	try {
		await core.initDb();
	} catch (error: unknown) {
		if (
			error instanceof Error &&
			error.message ===
				"Folderr DB entry not found, Folderr DB entry is required."
		) {
			core.logger.error(
				"Folderr has deemed that you have not set up this instance!",
			);
			core.logger.warn("Folderr will exit as per protocol.");
			process.exit(0);
		} else {
			core.logger.error(error, "Database initialization failed");
			Sentry.withScope((scope) => {
				scope.setTags({
					bootstrap: "true",
					failure: "database",
				});
				scope.captureException(error);
			});
			core.shutdownServer(
				"startup-handler/startFolderr",
				error instanceof Error ? error.message : String(error),
				1,
			);
			return;
		}
	}

	try {
		await core.initStorage();
	} catch (error: unknown) {
		core.logger.error(error, "Storage layer initialization failed");
		Sentry.withScope((scope) => {
			scope.setTags({
				bootstrap: true,
				failure: "storage",
			});
			scope.captureException(error);
		});
		core.shutdownServer(
			"startup-handler/startFolderr",
			error instanceof Error ? error.message : String(error),
			1,
		);
		return;
	}

	await tokenPurger(core.db);

	try {
		await core.registerServerPlugins();
	} catch (error: unknown) {
		core.logger.error(error, "Plugin registration failed");
		Sentry.withScope((scope) => {
			scope.setTags({
				bootstrap: true,
				failure: "plugins",
			});
			scope.captureException(error);
		});
		core.shutdownServer(
			"startup-handler/startFolderr",
			error instanceof Error ? error.message : String(error),
			1,
		);
		return;
	}

	await core.testEmailer();

	// API routes under /api, pages like /f/:id and /l/:id at the site root
	await core.registerRoutes("API", "/api");
	await core.registerRoutes("Routes", "");
	core.logRouteCount();

	await core.initFrontend();

	void queuePendingDeletions(core).catch((error: unknown) => {
		core.logger.error(error, "Could not re-queue pending deletions");
		Sentry.captureException(error);
	});
	// Uploads whose delete didn't finish; doesn't wait for the first sweep
	markedFileSweeper(core.db, core.storage);

	try {
		const listened = await core.listen();
		if (listened) {
			core.postInitCleanup();
		} else {
			core.logger.error("[FATAL] UNABLE TO LISTEN TO PORT");
			throw new Error("[FATAL] UNABLE TO LISTEN TO PORT");
		}
	} catch (error: unknown) {
		core.logger.error("[FATAL] UNABLE TO LISTEN TO PORT");
		if (error instanceof Error) {
			core.logger.error(error);
			core.logger.debug(error.stack);

			Sentry.withScope((scope) => {
				scope.setTags({
					bootstrap: true,
					failure: "listen",
				});
				scope.captureException(error);
			});
		}
	}
}
