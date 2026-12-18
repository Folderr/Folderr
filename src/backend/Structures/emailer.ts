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

import nodemailer, { type SentMessageInfo } from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import type { Core } from "../internals.js";
import * as constants from "./constants/index.js";
import { FolderrError } from "./folderr-error.js";
import type { FoldCodesI } from "./Utilities/fold-codes.js";
import codes from "./Utilities/status-codes.js";

export class EmailError extends FolderrError {
	constructor(
		message: string,
		options?: { cause?: unknown; foldCode?: keyof FoldCodesI },
	) {
		// Nodemailer names its failures with a string code, like "ETIMEDOUT" or "EAUTH"
		const cause = options?.cause as
			| {
					code?: unknown;
					originalCode?: unknown;
					command?: string;
					permanent?: boolean;
			  }
			| undefined;
		const code = typeof cause?.code === "string" ? cause.code : undefined;
		// A slow mail server isn't a bug, so a timeout is answered as a 503 without being reported.
		// Nodemailer's own timers report ETIMEDOUT; when the OS gives up connecting first, it reports
		// ESOCKET and keeps the socket's ETIMEDOUT in originalCode
		const timedOut =
			code === "ETIMEDOUT" || cause?.originalCode === "ETIMEDOUT";
		let statusCode: number | undefined;

		// Deliberately not handling the case of Nodemailer itself rejecting the email. That means the email regex is too loose
		const recipientRejected =
			code === "EENVELOPE" && cause?.command === "RCPT TO";
		const recipientRefused = recipientRejected && cause?.permanent; // Permanent refusal, bad email
		if (recipientRefused) statusCode = codes.unprocessableContent;
		else if (recipientRejected || timedOut)
			statusCode = codes.serviceUnavailable;

		super(
			recipientRefused ? "That address cannot receive email" : message,
			// A status code means we know how to answer it, so it's expected
			statusCode === undefined
				? { ...options, code }
				: { ...options, code, expected: true, statusCode },
		);
		this.name = "EmailError";
	}
}

/**
 *
 * @classdesc Handles emailing users
 *
 * @author VoidNulll
 *
 */
export default class Emailer {
	public active: boolean;

	private readonly mailer?: Mail;

	private readonly email?: string;

	readonly #core: Core;

	constructor(
		core: Core,
		email?: string,
		options?: {
			auth: {
				user: string;
				pass: string;
			};
			host: string;
			port?: number;
			secure?: boolean;
		},
		selfTest?: boolean,
	) {
		this.#core = core;
		this.active =
			Boolean(options?.auth.pass) && Boolean(options?.auth.user);
		if (this.active) {
			this.mailer = nodemailer.createTransport({
				...options,
				tls: { rejectUnauthorized: false }, // Should be added to options
				connectionTimeout: 45 * 1000,
			});
			this.email = email;
			if (selfTest) {
				console.log("Self testing email...");
				console.log("Sending email to", this.email);
				void this.mailer.sendMail({
					from: this.email,
					to: this.email,
					subject: "Folderr Test Email",
					text: "Testing Folderr SMTP abilities. If you got this email, it works.",
				});
			}
		}
	}

	validateEmail(email: string): boolean {
		return this.#core.regexs.email.test(email);
	}

	/**
	 * @desc Sends one email, or does nothing when the emailer isn't set up.
	 * Nodemailer's failures become an EmailError, so every caller gets the same handling
	 */
	async #send(
		mail: Mail.Options,
		failure: string,
	): Promise<null | SentMessageInfo> {
		if (!this.email || !this.mailer) {
			return null;
		}

		try {
			return await this.mailer.sendMail({ from: this.email, ...mail });
		} catch (error: unknown) {
			throw new EmailError(failure, {
				cause: error,
				foldCode: "emailFailed",
			});
		}
	}

	async verifyConnection(): Promise<{
		error: Error | undefined;
		success: boolean;
	}> {
		if (!this.mailer) {
			return {
				error: new Error("Emailer not activated"),
				success: false,
			};
		}

		let error: Error | undefined;
		let success = false;

		try {
			success = await this.mailer.verify();
		} catch (err: unknown) {
			if (err instanceof Error) {
				error = err;
			}

			success = false;
		}

		return { error, success };
	}

	async verifyEmail(
		email: string,
		verifyLink: string,
		username: string,
		instanceLink: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject: constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.VERIFY,
				text: constants.TEMPLATES.EMAILER_TEXTS.verify(
					username,
					verifyLink,
					instanceLink,
				),
			},
			"Failed to send verification email",
		);
	}

	async welcomeEmail(
		email: string,
		username: string,
		instanceLink: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject: constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.WELCOME,
				text: constants.TEMPLATES.EMAILER_TEXTS.welcome(
					username,
					instanceLink,
				),
			},
			"Failed to send welcome email",
		);
	}

	async forgotPasswordEmail(
		email: string,
		forgotLink: string,
		username: string,
		instanceLink: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject:
					constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.FORGOT_PASSWARD,
				text: constants.TEMPLATES.EMAILER_TEXTS.forgotPassword(
					username,
					instanceLink,
					forgotLink,
				),
				priority: "high",
			},
			"Failed to send password reset email",
		);
	}

	async warnEmail(
		email: string,
		reason: string,
		username: string,
		instanceLink: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject: constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.WARN,
				text: constants.TEMPLATES.EMAILER_TEXTS.warn(
					username,
					instanceLink,
					reason,
				),
				priority: "high",
			},
			"Failed to send warning email",
		);
	}

	async banEmail(
		email: string,
		reason: string,
		username: string,
		instanceLink: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject: constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.BAN,
				text: constants.TEMPLATES.EMAILER_TEXTS.ban(
					username,
					instanceLink,
					reason,
				),
				priority: "high",
			},
			"Failed to send ban email",
		);
	}

	async changeEmail(
		email: string,
		confirmLink: string,
		username: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject:
					constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.EMAIL_CHANGE,
				text: constants.TEMPLATES.EMAILER_TEXTS.emailChange(
					username,
					confirmLink,
				),
				priority: "low",
			},
			"Failed to send email change confirmation",
		);
	}

	async takedown(
		{
			email,
			username,
			id,
			type,
		}: {
			email: string;
			username: string;
			id: string;
			type: string;
		},
		instanceLink: string,
	): Promise<null | SentMessageInfo> {
		return this.#send(
			{
				to: email,
				subject: constants.ENUMS.RESPONSES.EMAILER_SUBJECTS.TAKEDOWN,
				text: constants.TEMPLATES.EMAILER_TEXTS.takedown(
					username,
					type,
					id,
					instanceLink,
				),
				priority: "low",
			},
			"Failed to send takedown email",
		);
	}
}
