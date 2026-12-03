import { join } from "path";
import type { Config } from "../handlers/config-handler";
import { LocalUploadManager } from "./local";
import type { UploadManager } from "./manager";

// We only have local for now so that'll have to do

export default async function (
	config: Config["server"],
): Promise<UploadManager> {
	const FILES_DIR = join(process.cwd(), "Files");
	const manager = new LocalUploadManager(FILES_DIR);
	await manager.init();
	return manager;
}
