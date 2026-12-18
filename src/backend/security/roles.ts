import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/admin/access";
import { necessaryStatements } from "./plugins/adminApproval";

const statement = {
	...defaultStatements,
	content: ["create", "update", "delete", "share"],
	user: [...defaultStatements.user, ...necessaryStatements.user],
} as const;

export const ac = createAccessControl(statement);

const user = ac.newRole({
	user: [],
	content: [],
	session: [],
});

const admin = ac.newRole({
	user: ["ban", "list", "delete", "get", "approve"], // What can an admin do to a user?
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

export type rolesStrings = keyof typeof roles;

type AdminRoles = Exclude<rolesStrings, "user">;
type UserRoles = Exclude<rolesStrings, AdminRoles>;

export const userRoles: UserRoles[] = ["user"];
export const adminRoles: AdminRoles[] = ["admin", "superuser"];

export function canDeleteRole(
	target?: rolesStrings,
	from?: rolesStrings,
): boolean {
	if (!target) return false;

	const canDelete = roles[target]?.authorize({ user: ["delete"] });
	if (!from) {
		return canDelete?.success;
	}

	if (!roles[from]?.authorize({ user: ["delete"] })?.success) {
		return false;
	}

	switch (target) {
		case "superuser": // Must delete self first
			return false;
		case "admin":
			if (from === "superuser") return true;
			return false;
		case "user":
			if (from === "superuser" || from === "admin") return true;
			return false;
	}
}
