import { defineErrorCodes } from "better-auth";

export const DELETION_ERROR_CODES = defineErrorCodes({
	USER_ALREADY_DELETING: "This user is already being deleted!",
	USER_DELETED: "This user has been deleted",
	USER_NOT_DELETING: "This user is not being deleted",
	SCRUBBING_DISABLED: "User scrubbing is turned off",
	USER_ALREADY_BANNED: "This user is already permanently banned",
	CANNOT_BAN_USER: "You can not ban this user (lacking permission)",
	CANNOT_DELETE_SELF: "Your account cannot be deleted!",
	CANNOT_DELETE_USER: "You can not delete this user (lacking permission)",
	// Copied from the admin plugin (same keys and messages), which only exports them from its client entry
	YOU_ARE_NOT_ALLOWED_TO_DELETE_USERS: "You are not allowed to delete users",
	YOU_CANNOT_REMOVE_YOURSELF: "You cannot remove yourself",
	ENDPOINTS_REPLACED:
		'These endpoints have been replaced by "POST /admin/soft-remove-user"',
	// Deliberately vague: says nothing about why, so it can't confirm a ban
	EMAIL_BANNED: "This email can't be used",
	BAN_ENDPOINT_REPLACED:
		'This endpoint has been replaced by "POST /admin/soft-ban-user"',
});
