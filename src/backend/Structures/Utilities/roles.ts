/**
 * Role checks for Folderr's own code. The roles themselves (what each may do through Better Auth's
 * admin endpoints) live in SecureCore's roles.ts; these only read a user's role.
 * Better Auth stores the role as text, and a user without one is a plain user
 */

/** An admin or the superuser */
export function isAdmin(role: string | null | undefined): boolean {
	return role === "admin" || role === "superuser";
}

/** The instance's owner, who can manage admins */
export function isSuperuser(role: string | null | undefined): boolean {
	return role === "superuser";
}
