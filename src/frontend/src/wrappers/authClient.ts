import { betterAuthConfigBase } from "@folderr-dev/sdk/auth";
import { createAuthClient } from "better-auth/vue";

export const client = createAuthClient(betterAuthConfigBase());
