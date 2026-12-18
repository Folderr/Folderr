import { createAuthClient } from "better-auth/vue";
import { betterAuthConfigBase } from "fldrr-web-sdk/auth";

export const client = createAuthClient(betterAuthConfigBase());
