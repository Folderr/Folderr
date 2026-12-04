import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/admin/access";

const statement = {
	...defaultStatements,
	content: ["create", "update", "delete", "share"],
} as const;

export const ac = createAccessControl(statement);

const user = ac.newRole({
	user: [],
	content: [],
	session: [],
});

const admin = ac.newRole({
	user: ["ban", "list", "delete", "get"], // What can an admin do to a user?
	content: ["update"], // Allow modification of user content
});

const superuser = ac.newRole({
	user: [
		...admin.statements.user,
		"impersonate",
		"impersonate-admins",
		"set-role",
		"update",
		"set-password", // For when a user can't reset their own password
	],
	content: statement.content,
	session: ["list", "revoke", "delete"],
});

export const roles = { user, admin, superuser };
