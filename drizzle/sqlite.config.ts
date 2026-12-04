import { defineConfig } from "drizzle-kit";

const basePath = "./src/backend/Structures/Database/Schemas/SQLite";

export default defineConfig({
	out: "./drizzle/sqlite",
	schema: [`${basePath}/sqlite.ts`, `${basePath}/auth.ts`],
	dialect: "sqlite",
});
