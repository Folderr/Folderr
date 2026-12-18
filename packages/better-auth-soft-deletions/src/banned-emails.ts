import { getCurrentAdapter } from "@better-auth/core/context";
import { createHMAC } from "@better-auth/utils/hmac";

/**
 * Emails of permanently banned users, kept as keyed hashes so they can be refused on sign-up and
 * email change without storing the address. HMAC rather than a password hash: it has no per-row
 * salt, so a lookup is one indexed query, and the secret key stops anyone holding only the
 * database from testing guessed addresses against it.
 */

export type BannedEmailOptions = {
	/**
	 * Key for hashing banned emails. Changing it makes every existing entry stop matching, so set
	 * a key of its own instead of relying on the default, which changes if Better Auth's does.
	 * @default Better Auth's `secret`
	 */
	secret?: string;
	/**
	 * Turns an email into the form that gets hashed. Two emails that normalize the same are treated
	 * as the same address. Folding aliases (`+tags`, Gmail dots) catches more evasion, at the risk
	 * of blocking someone else's address.
	 * @default trims and lowercases
	 */
	normalizeEmail?: (email: string) => string;
};

/** {@link BannedEmailOptions} with the defaults filled in, except the secret: that's per request. */
export type BannedEmailConfig = {
	secret?: string;
	normalizeEmail: (email: string) => string;
};

export const resolveBannedEmailConfig = (
	options?: BannedEmailOptions,
): BannedEmailConfig => ({
	secret: options?.secret,
	normalizeEmail:
		options?.normalizeEmail ?? ((email) => email.trim().toLowerCase()),
});

type Adapter = Parameters<typeof getCurrentAdapter>[0];

const hashEmail = (
	config: BannedEmailConfig,
	fallbackSecret: string,
	email: string,
) =>
	createHMAC("SHA-256", "hex").sign(
		config.secret ?? fallbackSecret,
		config.normalizeEmail(email),
	);

const findByHash = async (adapter: Adapter, emailHash: string) =>
	// The transaction's adapter when one is running, so this never waits on a second connection
	(await getCurrentAdapter(adapter)).findOne({
		model: "bannedEmail",
		where: [{ field: "emailHash", value: emailHash }],
	});

/** Whether `email` belongs to a permanently banned user. */
export async function isEmailBanned(
	adapter: Adapter,
	config: BannedEmailConfig,
	fallbackSecret: string,
	email: string,
): Promise<boolean> {
	const emailHash = await hashEmail(config, fallbackSecret, email);
	return (await findByHash(adapter, emailHash)) !== null;
}

/** Records `email` as banned. Safe to run twice: an email already on the list is left alone. */
export async function banEmail(
	adapter: Adapter,
	config: BannedEmailConfig,
	fallbackSecret: string,
	email: string,
	reason: string | null,
): Promise<void> {
	const emailHash = await hashEmail(config, fallbackSecret, email);
	if (await findByHash(adapter, emailHash)) return;
	await (await getCurrentAdapter(adapter)).create({
		model: "bannedEmail",
		data: { emailHash, reason, createdAt: new Date() },
	});
}
