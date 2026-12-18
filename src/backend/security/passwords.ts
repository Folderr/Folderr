import * as argon2 from "argon2";
import { APIError, defineErrorCodes } from "better-auth";
import * as constants from "../Structures/constants/index";

export enum PASSWORDS {
	MINIMUM_LENGTH = 8,
	MAX_LENGTH = 256,
	TIME_COST = 10,
}

const PASSWORD_REGEX = /^(?=.*\p{L})(?=.*[\p{M}\p{Z}\p{P}\p{S}]).{8,256}$/u;

export const PASSWORD_ERRORS = defineErrorCodes({
	STRENGTH: constants.ENUMS.RESPONSES.PASSWORD.PASSWORD_REQUIREMENTS,
	NO_NUL: constants.ENUMS.RESPONSES.PASSWORD.NO_NUL,
});

export function passwordChecks(password: string) {
	const match = PASSWORD_REGEX.test(password);
	if (password.length < PASSWORDS.MINIMUM_LENGTH || !match) {
		throw APIError.from("BAD_REQUEST", PASSWORD_ERRORS.STRENGTH);
	}

	if (password.includes("\0")) {
		throw APIError.from("BAD_REQUEST", PASSWORD_ERRORS.NO_NUL);
	}

	return;
}

export async function hashPass(password: string): Promise<string> {
	return argon2.hash(password, { timeCost: PASSWORDS.TIME_COST });
}

export async function verifyPassword(data: {
	hash: string;
	password: string;
}): Promise<boolean> {
	return argon2.verify(data.hash, data.password);
}
