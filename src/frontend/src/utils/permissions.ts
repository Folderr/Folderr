export function hasRoles(roles: string, targetRoles: string[]) {
	return roles.split(",").some((role) => targetRoles.includes(role));
}
