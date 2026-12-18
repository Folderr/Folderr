import jwt, { type Algorithm } from "jsonwebtoken";
import { ulid } from "ulidx";

const { JsonWebTokenError } = jwt;

// Handles all Mirror related functionality
export default class Mirrors {
	readonly #algorithms: Algorithm[];

	readonly #secretKey: string;

	constructor(secretKey: string) {
		this.#algorithms = ["HS512"];
		this.#secretKey = secretKey;
	}

	async genMirrorKey(
		url: string,
		mirrorURL: string,
	): Promise<{ key: string; id: string }> {
		const id = ulid();
		return {
			key: jwt.sign(
				{
					url,
					mirrorURL,
				},
				this.#secretKey,
				{
					issuer: "folderr",
					jwtid: id,
					expiresIn: "1h",
					algorithm: this.#algorithms[0],
					audience: "mirror",
				},
			),
			id,
		};
	}

	verifyMirrorKey(
		message: {
			res: string;
			token: string;
		},
		id: string,
		url: string,
		mirrorURL: string,
	): boolean {
		try {
			const out = jwt.verify(message.token, this.#secretKey, {
				issuer: "folderr",
				algorithms: this.#algorithms,
				audience: "mirror",
			});
			return Boolean(
				out &&
					typeof out === "object" &&
					out.jti === id &&
					out.url === url &&
					out.mirrorURL === mirrorURL &&
					message.res === "Mirror Operational",
			);
		} catch (error: unknown) {
			if (error instanceof JsonWebTokenError) {
				return false;
			}
			throw new Error("Verifying the Mirror key failed", {
				cause: error,
			});
		}
	}
}
