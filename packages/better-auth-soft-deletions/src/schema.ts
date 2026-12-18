import type { BetterAuthPluginDBSchema } from "better-auth";

export default {
	user: {
		fields: {
			deletionRequestedAt: {
				type: "date",
				required: false,
				input: false,
				index: true,
			},
			// Set when the user is scrubbed. Marks it as deleted for good, so nothing can
			// unban, edit, delete or ban it again
			deletedAt: {
				type: "date",
				required: false,
				input: false,
				index: true,
			},
		},
	},
	// Permanently banned emails, as keyed hashes (see banned-emails.ts). No user id: the entry
	// outlives the user's data, and nothing should lead from it back to them
	bannedEmail: {
		fields: {
			emailHash: {
				type: "string",
				required: true,
				unique: true,
				input: false,
			},
			reason: {
				type: "string",
				required: false,
				input: false,
			},
			createdAt: {
				type: "date",
				required: true,
				input: false,
			},
		},
	},
} satisfies BetterAuthPluginDBSchema;
