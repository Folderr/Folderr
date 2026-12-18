import { defineStore } from "pinia";
import { client as authClient } from "../wrappers/authClient.js";

/** The parts of a Better Auth API key the account page shows. The key itself is only returned on creation */
export type ApiKey = {
	id: string;
	name: string | null;
	/** The first few characters of the key, so users can tell keys apart */
	start: string | null;
	createdAt: Date | string;
	expiresAt: Date | string | null;
};

type Tokens = {
	tokens?: ApiKey[];
};

export const useTokens = defineStore("tokens", {
	state: (): Tokens => ({
		tokens: undefined,
	}),
	actions: {
		setTokens(payload: ApiKey[]) {
			this.tokens = payload;
		},
		async loadTokens() {
			const { data, error } = await authClient.apiKey.list();
			if (error) {
				throw new Error(error.message ?? error.statusText);
			}

			this.setTokens((data?.apiKeys ?? []) as ApiKey[]);
		},
	},
});

/* If (import.meta.hot) {
	 import.meta.hot.accept(acceptHMRUpdate(useTokens, import.meta.hot));
} */
