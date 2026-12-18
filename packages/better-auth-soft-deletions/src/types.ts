import type { InferOptionSchema, User } from "better-auth";
import type { BannedEmailOptions } from "./banned-emails.js";
import type schema from "./schema.js";

export type UserWithDeletion = User & {
	deletionRequestedAt: Date | null;
	deletedAt?: Date | null;
	role: string;
	username?: string;
	banned: boolean;
	banReason: string | null;
	banExpires: Date | null;
};

export type OnUserDeletion = (
	id: string,
	username?: string,
) => Promise<boolean>;

export type OnScrubUser = (id: string) => Promise<boolean>;

export type CanDeleteSelf = (role: string) => boolean;

/**
 * Whether `actorRole` may delete users at all (no `targetRole`), or delete a user holding
 * `targetRole`. Named so the two roles can't be swapped by argument order.
 */
export type CanDeleteRole = (roles: {
	actorRole: string;
	targetRole?: string;
}) => boolean;

export interface SoftDeletionOptions {
	/** Runs the apps deletion. Return false to roll user state back */
	onUserDeletion: OnUserDeletion;
	canDeleteSelf: CanDeleteSelf;
	canDeleteRole: CanDeleteRole;
	/**
	 * Disables the built-in ban functionality (not unban) of Better Auth
	 * @default false
	 */
	disableAdminBans?: boolean;
	/** @default "User deletion success" */
	deletionMessage?: string;
	/** @default "The user has been banned" */
	bannedMessage?: string;
	/** Scrub the user after deletion */
	scrubUser?: {
		onScrubUser?: OnScrubUser;
		/** @default true */
		enabled?: boolean;
		/** @default "immediate" */
		state?: "deferred" | "immediate";
	};
	/**
	 * How permanently banned emails are hashed and compared. A permanent ban stores a keyed hash
	 * of the user's email, and that email is then refused when creating a user or changing an email
	 */
	bannedEmails?: BannedEmailOptions;
	schema?: InferOptionSchema<typeof schema>;
}
