/**
 * @fileoverview Codes sent as a response's `code`. The numbers are part of the API: clients
 * (the web SDK, the frontend) match on them, so never renumber a code or reuse a removed number.
 * Gaps are codes that were removed because nothing sent them.
 */

export const FoldCodes = {
	fileParserError: 1000,
	noFile: 1001,
	fileMimeError: 1003,
	fileSizeLimit: 1004,
	noUserFound: 1008,
	alreadyBanned: 1009,
	invalidPassword: 1012,
	illegalPassword: 1013,
	passwordSize: 1014,
	usernameOrEmailTaken: 1016,
	illegalUsername: 1017,
	usernameSizeLimit: 1018,
	shortUrlNotFound: 1022,
	userDenied: 1033,
	tokenSizeLimit: 1037,
	mirrorReject: 1049,
	mirrorInvalidUrl: 1050,
	dbNotFound: 1054,
	securityError: 1056,
	badEmail: 1058,
	emailerNotConfigured: 1059,
	bannedEmail: 1060,
	emailSent: 1061,
	emailFailed: 1062,
	signupsClosed: 1063,
	mirrorTaken: 1064,
} as const;

/** Every fold code by name. Derived from FoldCodes, so the two can't drift apart */
export type FoldCodesI = { [K in keyof typeof FoldCodes]: number };
