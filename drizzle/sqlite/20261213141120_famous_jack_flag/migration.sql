CREATE TABLE `banned_emails` (
	`id` text PRIMARY KEY,
	`email_hash` text NOT NULL UNIQUE,
	`reason` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `users` ADD `deleted_at` integer;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`username` text UNIQUE,
	`display_username` text,
	`role` text,
	`banned` integer DEFAULT false,
	`ban_reason` text,
	`ban_expires` integer,
	`approved_at` integer,
	`approved_by` text,
	`approval_initially_required` integer,
	`deletion_requested_at` integer,
	`deleted_at` integer,
	CONSTRAINT `fk_users_approved_by_users_id_fk` FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
INSERT INTO `__new_users`(`id`, `name`, `email`, `email_verified`, `image`, `created_at`, `updated_at`, `username`, `display_username`, `role`, `banned`, `ban_reason`, `ban_expires`, `deletion_requested_at`, `approved_at`, `approved_by`, `approval_initially_required`) SELECT `id`, `name`, `email`, `email_verified`, `image`, `created_at`, `updated_at`, `username`, `display_username`, `role`, `banned`, `ban_reason`, `ban_expires`, `deletion_requested_at`, `approved_at`, `approved_by`, `approval_initially_required` FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
DROP INDEX IF EXISTS `users_approved_idx`;--> statement-breakpoint
CREATE INDEX `users_approvedAt_idx` ON `users` (`approved_at`);--> statement-breakpoint
CREATE INDEX `users_deletionRequestedAt_idx` ON `users` (`deletion_requested_at`);--> statement-breakpoint
CREATE INDEX `users_deletedAt_idx` ON `users` (`deleted_at`);