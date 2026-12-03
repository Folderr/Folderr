import type { FastifyReply } from "fastify";
import type { Readable } from "stream";
import {
	type routeType,
	uploadName,
} from "../Structures/Utilities/upload-types";
import { baseType, EXTENSION, isInline, OCTET_STREAM } from "../security/files";

export type StoredData = {
	contentType: string;
	extension: string;
	type: ReturnType<typeof routeType>;
};

export type UploadReturnType =
	| {
			status: "ok";
			data: StoredData;
	  }
	| {
			status: "bad request" | "too large";
	  }
	| {
			status: "security violation";
			details:
				| "executable disallowed"
				| "unsupported extension"
				| "mime mismatch";
	  };

export type UploadContext = {
	report: (error: unknown) => void;
	save: (stored: StoredData) => Promise<void>;
};

export type UploadSource = Readable & { truncated: boolean };

export abstract class UploadManager {
	/** @fastify/multipart's RequestFileTooLargeError, recognized by its code so no Fastify instance is needed */
	protected isFileTooLarge(error: unknown): boolean {
		return (
			error instanceof Error &&
			(error as { code?: unknown }).code === "FST_REQ_FILE_TOO_LARGE"
		);
	}

	protected isUsableExtension(extension: string): boolean {
		return extension === "" || EXTENSION.test(extension);
	}

	abstract init(): Promise<void>;

	abstract writeUpload(
		id: string,
		extension: string,
		stream: UploadSource,
		ctx: UploadContext,
	): Promise<UploadReturnType>;

	// File already gone? Success
	abstract removeUpload(id: string, extension: string): Promise<void>;

	protected async _cleanup(
		id: string,
		extension: string,
		report: (error: unknown) => void,
		reason?: string,
	): Promise<void> {
		await this.removeUpload(id, extension).catch((error: unknown) => {
			report(
				reason
					? new Error(
							`Couldn't remove upload ${id} after ${reason}`,
							{ cause: error },
						)
					: error,
			);
		});
	}

	sendUpload(
		id: string,
		extension: string,
		contentType: string,
		reply: FastifyReply,
	): Promise<FastifyReply> {
		const type = baseType(contentType);
		const inline = isInline(type);

		let responseContentType = OCTET_STREAM;
		if (inline) {
			responseContentType =
				type === "text/plain" ? "text/plain; charset=utf-8" : type;
		}

		reply
			.status(200)
			.header("Content-Type", responseContentType)
			.header(
				"Content-Disposition",
				inline
					? "inline"
					: `attachment; filename="${uploadName(id, extension)}"`,
			)
			.header("X-Content-Type-Options", "nosniff");

		return this.sendBody(id, extension, reply);
	}

	protected abstract sendBody(
		id: string,
		extension: string,
		reply: FastifyReply,
	): Promise<FastifyReply>;
}
