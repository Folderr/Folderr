import { defineRelations } from "drizzle-orm";
import { blob, index, int, sqliteTable, text } from "drizzle-orm/sqlite-core";

import * as authSchemas from "./auth.js";

// The database is kept mostly lean so most values aren't nullable

export const userPrivacyChoices = sqliteTable("user_privacy_choices", {
	userId: text()
		.primaryKey()
		.references(() => authSchemas.users.id, { onDelete: "cascade" }),
	dataCollection: int({ mode: "boolean" }).default(false).notNull(),
	updatedAt: int({ mode: "timestamp_ms" })
		.notNull()
		.$defaultFn(() => new Date())
		.$onUpdateFn(() => new Date()),
});

export const userNotifications = sqliteTable(
	"user_notifications",
	{
		id: text().primaryKey(),
		title: text().notNull(),
		content: text().notNull(),
		createdAt: int({ mode: "timestamp_ms" })
			.notNull()
			.$defaultFn(() => new Date()),
		userId: text()
			.notNull()
			.references(() => authSchemas.users.id, { onDelete: "cascade" }),
	},
	(table) => [
		index("notification_user_idx").on(table.userId, table.createdAt),
	],
);

export const adminNotifications = sqliteTable(
	"admin_notifications",
	{
		id: text().primaryKey(),
		title: text().notNull(),
		content: text().notNull(),
		createdAt: int({ mode: "timestamp_ms" })
			.notNull()
			.$defaultFn(() => new Date()),
		userId: text().references(() => authSchemas.users.id, {
			onDelete: "cascade",
		}),
	},
	(table) => [index("admin_notifications_paging_idx").on(table.createdAt)],
); // This should sort from newest first (DESC)

export const customDomains = sqliteTable(
	"custom_domains",
	{
		domain: text().primaryKey(),
		userId: text()
			.notNull()
			.references(() => authSchemas.users.id, { onDelete: "cascade" }),
		createdAt: int({ mode: "timestamp_ms" })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [index("custom_domain_user_idx").on(table.userId)],
);

export const links = sqliteTable(
	"links",
	{
		link: text().notNull(), // The "to" link
		owner: text()
			.notNull()
			.references(() => authSchemas.users.id, { onDelete: "cascade" }), // Alternatively, no action if we wish to keep a users links
		id: text().primaryKey(),
		createdAt: int({ mode: "timestamp_ms" })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(table) => [index("links_paging_idx").on(table.owner, table.createdAt)],
);

export const files = sqliteTable(
	"files",
	{
		id: text().primaryKey(),
		owner: text()
			.notNull()
			.references(() => authSchemas.users.id, { onDelete: "restrict" }),
		createdAt: int({ mode: "timestamp_ms" })
			.notNull()
			.$defaultFn(() => new Date()),
		contentType: text().notNull(), // The type of content
		ext: text().notNull(), // Content extension
		markedForDeletion: int({ mode: "boolean" }).notNull().default(false),
	},
	(table) => [index("files_paging_idx").on(table.owner, table.createdAt)],
);

export const folderr = sqliteTable("folderr", {
	publicKeyJWT: blob({ mode: "buffer" }).notNull(),
	createdAt: int({ mode: "timestamp_ms" })
		.notNull()
		.$defaultFn(() => new Date()),
	id: int().primaryKey().default(1),
});

export const relations = defineRelations(
	{
		owners: authSchemas.users,
		userNotifications,
		links,
		files,
		customDomains,
		userPrivacyChoices,
	},
	(r) => ({
		owners: {
			files: r.many.files({
				from: r.owners.id,
				to: r.files.owner,
			}),
			notifications: r.many.userNotifications({
				from: r.owners.id,
				to: r.userNotifications.userId,
			}),
			privacy: r.one.userPrivacyChoices({
				from: r.owners.id,
				to: r.userPrivacyChoices.userId,
			}),
			cURLs: r.many.customDomains({
				from: r.owners.id,
				to: r.customDomains.userId,
			}),
		},
	}),
);
