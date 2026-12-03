import type { FastifyReply } from "fastify";
import { fileTypeFromFile } from "file-type";
import { createWriteStream } from "fs";
import { mkdir, rename, rm } from "fs/promises";
import { join } from "path";
import { pipeline } from "stream/promises";
import {
	readStart,
	routeType,
	uploadName,
} from "../Structures/Utilities/upload-types";
import { checkUploadType, isExecutableExtension } from "../security/files";
import type {
	StoredData,
	UploadContext,
	UploadReturnType,
	UploadSource,
} from "./manager";
import { UploadManager } from "./manager";

export class LocalUploadManager extends UploadManager {
	#FILES_DIR: string;
	#MAX_MODE_DIR: number;
	#MODE_FILES: number;
	constructor(files_directory: string, maxMode: number = 0o2770) {
		super();
		this.#FILES_DIR = files_directory;
		this.#MAX_MODE_DIR = maxMode;
		this.#MODE_FILES = 0o640;
	}

	async init(): Promise<void> {
		await mkdir(this.#FILES_DIR, {
			recursive: true,
			mode: this.#MAX_MODE_DIR,
		});

		// TODO: Check MODE of directory for file access and too high of access
		// Possibility: Automatic shutdown when access is too high.
		// Alternative possibility: Allow the user to restart Folderr with FOLDERR_CHMOD=true to modify perms
	}

	async writeUpload(
		id: string,
		extension: string,
		stream: UploadSource,
		ctx: UploadContext,
	): Promise<UploadReturnType> {
		// Nothing has been read yet, so drain the stream to let the request finish
		if (!this.isUsableExtension(extension)) {
			stream.resume();
			return {
				status: "security violation",
				details: "unsupported extension",
			};
		}

		if (isExecutableExtension(extension)) {
			stream.resume();
			return {
				status: "security violation",
				details: "executable disallowed",
			};
		}

		const filepath = this.uploadPath(id, extension);
		let writeError: unknown;
		const destination = createWriteStream(filepath, {
			mode: this.#MODE_FILES,
		});

		destination.once("error", (error) => {
			writeError = error;
		});

		try {
			await pipeline(stream, destination);
		} catch (error: unknown) {
			await this._cleanup(id, extension, ctx.report);
			if (this.isFileTooLarge(error)) {
				return { status: "too large" };
			}

			// Our side failed to write, not the client's upload
			if (writeError) {
				throw writeError;
			}

			return { status: "bad request" };
		}

		if (stream.truncated) {
			await this._cleanup(id, extension, ctx.report);
			return { status: "too large" };
		}

		// Check what the saved file really is from its first bytes
		const detected = await fileTypeFromFile(filepath).catch(
			() => undefined,
		);
		const check = checkUploadType(
			extension,
			await readStart(filepath, 2),
			detected,
		);

		if (!check.ok) {
			await this._cleanup(id, extension, ctx.report);
			return {
				status: "security violation",
				details:
					check.reason === "executable"
						? "executable disallowed"
						: "mime mismatch",
			};
		}

		// Store it under the extension its contents show
		if (check.ext !== extension) {
			try {
				await rename(filepath, this.uploadPath(id, check.ext));
			} catch (error: unknown) {
				// The rename failed, so the file is still under the original extension
				await this._cleanup(id, extension, ctx.report);
				throw error;
			}
		}

		const stored: StoredData = {
			extension: check.ext,
			contentType: check.contentType,
			type: routeType(check.contentType),
		};

		try {
			await ctx.save(stored);
		} catch (error: unknown) {
			await this._cleanup(
				id,
				stored.extension,
				ctx.report,
				"its record couldn't save",
			);
			throw error;
		}
		return { status: "ok", data: stored };
	}

	async removeUpload(id: string, extension: string): Promise<void> {
		// Never pass recursive: a path that turns out to be a directory should fail, not delete
		// the tree. (rm's maxRetries only applies with recursive, so a locked file isn't retried.)
		await rm(this.uploadPath(id, extension), { force: true });
	}

	protected async sendBody(
		id: string,
		extension: string,
		reply: FastifyReply,
	): Promise<FastifyReply> {
		return reply.sendFile(uploadName(id, extension), this.#FILES_DIR, {
			contentType: false,
			immutable: true,
			maxAge: "3h",
		});
	}

	/**
	 * Where an upload lives on disk. Every write and delete goes through here, so an
	 * extension that could leave FILES_DIR is refused in one place. (sendFile takes a
	 * root and guards against that itself.)
	 */
	private uploadPath(id: string, extension: string): string {
		if (!this.isUsableExtension(extension)) {
			throw new Error(`Refusing unsafe upload extension for ${id}`);
		}

		return join(this.#FILES_DIR, uploadName(id, extension));
	}
}
