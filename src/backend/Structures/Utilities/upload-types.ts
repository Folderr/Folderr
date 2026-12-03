/**
 * @license
 *
 * Folderr is an open source image host. https://github.com/Folderr
 * Copyright (C) 2020 Folderr
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.

 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.

 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 */

/**
 * How uploads are named and typed: size limits, extensions, link names and which
 * link route an upload is served from. Storing, deleting and sending the files
 * themselves is up to the upload manager (src/backend/upload-managers/).
 */

import type { FastifyReply } from "fastify";
import { open } from "fs/promises";
import { baseType, EXTENSION, isInline } from "../../security/files";

/** The largest upload accepted, in bytes */
export const MAX_UPLOAD_BYTES = 10_000_000_000;

/** The upload limit as people read it */
export const MAX_UPLOAD_LABEL = `${MAX_UPLOAD_BYTES / 1_000_000_000} GB`;

/**
 * The extension to store an upload under: lowercase, "" when the name has none
 * (dotfiles included), or undefined when it isn't safe to use in a path or URL.
 */
export function uploadExtension(filename: string): string | undefined {
	const dot = filename.lastIndexOf(".");
	if (dot <= 0) {
		return "";
	}

	const ext = filename.slice(dot + 1).toLowerCase();
	return EXTENSION.test(ext) ? ext : undefined;
}

/** An upload's file and link name: "<id>.<ext>", or just "<id>" when it has no extension */
export function uploadName(id: string, ext: string): string {
	return ext ? `${id}.${ext}` : id;
}

/** Splits a link's last part back into the upload's ID and extension: "abc.png" -> abc, png */
export function parseUploadName(name: string): { id: string; ext: string } {
	const dot = name.indexOf(".");
	return dot === -1
		? { id: name, ext: "" }
		: { id: name.slice(0, dot), ext: name.slice(dot + 1) };
}

/** Which link route an upload is served from */
export function routeType(contentType: string): "image" | "video" | "file" {
	if (isInline(contentType)) {
		const base = baseType(contentType);
		if (base.startsWith("image/")) {
			return "image";
		}

		if (base.startsWith("video/")) {
			return "video";
		}
	}

	return "file";
}

/** The first bytes of a saved upload */
export async function readStart(path: string, length: number): Promise<Buffer> {
	const handle = await open(path, "r");
	try {
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

/** Undo UploadManager.sendUpload's headers when we end up not sending the file */
export function clearUploadHeaders(reply: FastifyReply): void {
	reply.removeHeader("content-type");
	reply.removeHeader("content-disposition");
	reply.removeHeader("x-content-type-options");
}
