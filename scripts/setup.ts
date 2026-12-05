import { Buffer } from "buffer";
import fs from "fs/promises";
import os from "os";
import { join } from "path";
import process from "process";
import readline from "readline";
import { Writable } from "stream";
import locations from "../internal/locations.json" with { type: "json" };
import { loadConfig } from "../src/backend/handlers/config-handler.js";
import Core from "../src/backend/Structures/core.js";
import { normalizeInput } from "../src/backend/Structures/Database/db-class.js";
import { createAuth } from "../src/backend/security/better-auth.js";

class MuteStreamHandler {
	public muted: boolean;

	public stream: Writable;

	constructor() {
		this.muted = false;
		this.stream = new Writable({
			write: (chunk, encoding, callback) => {
				if (!this.isMuted()) {
					// Why is it like this Node? Fuck off.
					process.stdout.write(
						chunk as string | Uint8Array,
						encoding,
					);
				}

				callback();
			},
		});
	}

	isMuted(): boolean {
		return this.muted;
	}
}

const stream = new MuteStreamHandler();

const rl = readline.createInterface({
	input: process.stdin,
	output: stream.stream,
	terminal: true,
});

async function getKeyLocation(redo?: boolean): Promise<string> {
	if (process.env.PUBLIC_KEY && process.env.PRIVATE_KEY) {
		return "none";
	}

	const homedir = os.homedir();
	const keyDirOption = join(homedir, ".folderr/keys");
	const redoQuestion =
		"That is not an option, please re-read the question and the options carefully";
	const question =
		"Would you like your private key to be held under your home directory or internally?\n" +
		"The home directory is for running multiple of the same instance on the same machine" +
		"with the same user." +
		" Folderr does not recommend this." +
		"\nIf you choose to have multiple different instances, do not choose this option" +
		`\nThe location it would be stored under for your home directory is "${keyDirOption}"` +
		'\nYour options are: "homedir" or "internal"\n> ';
	const options = new Set(["homedir", "internal"]);
	return new Promise<string>((resolve) => {
		rl.question(redo ? redoQuestion : question, (answer) => {
			if (!answer) {
				resolve(getKeyLocation(true));
			} else if (["quit", "q"].includes(answer)) {
				rl.write("Exiting setup by user decision.");
				rl.close();
				process.exit();
			} else if (!options.has(answer)) {
				resolve(getKeyLocation(true));
			} else if (answer === "homedir") {
				resolve(keyDirOption);
			} else if (answer === "internal") {
				resolve("internal");
			} else {
				resolve(getKeyLocation(true));
			}
		});
	});
}

async function askUsername(core: Core): Promise<string> {
	return new Promise<string>((resolve) => {
		if (process.env.folderr_username) {
			if (!core.regexs.username.test(process.env.folderr_username)) {
				throw new Error('ENV Var "username" invalid.');
			}

			resolve(process.env.folderr_username);
			return;
		}

		const q =
			"What would you like your username to be? Note: Usernames can only contain lowercase letters, numbers, and an underscore\n> ";
		rl.question(q, (answer: string) => {
			if (!answer) {
				rl.write("Give me a username!\n");
				resolve(askUsername(core));
				return;
			}

			if (answer === "q" || answer === "quit") {
				rl.write("Quitting...");
				process.exit(); // This is a cli app, thanks.
			}

			if (!core.regexs.username.test(answer)) {
				rl.write("Invalid username! Retry!\n");
				resolve(askUsername(core));
				return;
			}

			resolve(answer);
		});
	});
}

async function askPassword(core: Core, confirm?: boolean): Promise<string> {
	let q =
		"What would you like your password to be?" +
		"\nYour password must be 8-32 characters long," +
		"\nInclude 1 uppercase & lowercase letter," +
		"\nInclude 1 number," +
		"\nYour password may have these special characters: #?!@$%^&*-_[]" +
		"\n> ";
	if (confirm) {
		q = "Re-enter your password\n> ";
	}

	return new Promise<string>((resolve) => {
		if (process.env.folderr_password) {
			if (!core.regexs.password.test(process.env.folderr_password)) {
				throw new Error('ENV Var "password" invalid.');
			}

			resolve(process.env.folderr_password);
			return;
		}

		rl.question(q, (answer: string) => {
			stream.muted = false;
			if (!answer) {
				console.log("I require a password!\n");
				resolve(askPassword(core, confirm));
				return;
			}

			if (answer === "q" || answer === "quit") {
				console.log("Quitting...");
				process.exit(); // This is a cli app, thanks.
			}

			if (!core.regexs.password.test(answer)) {
				console.log("Invalid password! Try again!\n");
				resolve(askPassword(core, confirm));
				return;
			}

			resolve(answer);
		});
		stream.muted = true;
	});
}

async function askEmail(core: Core): Promise<string> {
	return new Promise<string>((resolve) => {
		if (process.env.folderr_email) {
			if (!core.regexs.email.test(process.env.folderr_email)) {
				throw new Error('ENV Var "email" invalid.');
			}

			resolve(process.env.folderr_email);
			return;
		}

		rl.question("What is your email?\n> ", (answer: string) => {
			if (!answer) {
				rl.write("I need an email!\n");
				resolve(askEmail(core));
				return;
			}

			if (answer === "q" || answer === "quit") {
				rl.write("Quitting...");
				process.exit(); // This is a cli app, thanks.
			}

			if (!core.emailer.validateEmail(answer)) {
				rl.write("Invalid Email!\n");
				resolve(askEmail(core));
				return;
			}

			resolve(answer);
		});
	});
}

async function confirmDetails(
	username: string,
	email: string,
	password: string,
	redo?: boolean,
): Promise<"yes" | "no"> {
	if (
		process.env.folderr_username &&
		process.env.folderr_password &&
		process.env.folderr_email
	) {
		return "yes";
	}

	let question =
		"Confirm this is the email, username, and password you want for the owner account:\n" +
		`Username: ${username}\n` +
		`Password: ${password}\n` +
		`Email: ${email}\n` +
		"Is this correct? (yes/no)\n" +
		"> ";
	if (redo) {
		question = `That is not an option.\n${question}`;
	}

	return new Promise<"yes" | "no">((resolve) => {
		rl.question(question, (answer) => {
			if (!answer) {
				rl.write("I need confirmation. Let's try this again.");
				resolve(confirmDetails(username, email, password));
			} else if (answer === "q" || answer === "quit") {
				rl.write("Quitting...");
				process.exit();
			} else if (["yes", "y"].includes(answer)) {
				resolve("yes");
			} else if (["no", "n"].includes(answer)) {
				resolve("no");
			} else {
				resolve(confirmDetails(username, email, password, true));
			}
		});
	});
}

async function keyGen(
	core: Core,
): Promise<{ privateKey: string; publicKey: string }> {
	let keys: { privateKey: string; publicKey: string };
	if (process.env.PUBLIC_KEY && process.env.PRIVATE_KEY) {
		const crypto = await import("crypto");
		try {
			const data = crypto.publicEncrypt(
				process.env.PUBLIC_KEY,
				Buffer.from("Hi! I'm Folderr!"),
			);
			const decrypted = crypto.privateDecrypt(
				process.env.PRIVATE_KEY,
				data,
			);
			if (decrypted.toString() !== "Hi I'm Folderr") {
				throw new Error("Public key and private key do not match!");
			}

			keys = {
				privateKey: process.env.PRIVATE_KEY,
				publicKey: process.env.PUBLIC_KEY,
			};
		} catch (error: unknown) {
			if (error instanceof Error) {
				throw new Error(error.message, {
					cause: error,
				});
			}

			throw new Error(
				"Something went wrong when checking the keys. Maybe the keys are incorrect.",
				{
					cause: error,
				},
			);
		}
	} else {
		keys = await core.Utils.genKeyPair();
	}

	return keys;
}

(async () => {
	rl.write(
		"Welcome to the Folderr setup CLI!\nGive us a moment while we check setup status...",
	);
	try {
		// The same checks as the server, so setup stops on exactly what would stop Folderr starting.
		// Files in configs/, FOLDERR_ environment variables, or a mix of both all work
		loadConfig();
	} catch (error: unknown) {
		rl.write(
			`${error instanceof Error ? error.message : String(error)}\n\n` +
				"Folderr isn't configured yet, or its config has problems (listed above).\n" +
				"Copy the files in configs.example/ to configs/ and fill them in, or set the matching " +
				"FOLDERR_ environment variables shown in those files, then run setup again.\n" +
				"If the files are there, check that Folderr can read them. See " +
				"https://folderr.net/guides/folderr/config for more details/guidance\n",
		);
		rl.close();
		process.exit(1);
	}

	const keysConfigured = locations.keyConfigured;
	console.log(keysConfigured);
	const core = new Core();
	process.env.setup = "true";
	await core.initDb();
	try {
		const folderr = await core.db.fetchFolderr();
		if (folderr && keysConfigured) {
			rl.write("Folderr appears to have been setup previously. Exiting");
			rl.close();
			process.exit();
		}
	} catch (error: unknown) {
		if (
			error instanceof Error &&
			error.message !==
				"Folderr DB entry not found, Folderr DB entry is required."
		) {
			rl.close();
			const unknownError =
				"An error occured during setup. " +
				"If you find there are no issues relating to this error, " +
				"please create an issue on our github at" +
				"https://github.com/Folderr/Folderr/issues with the details below:\n" +
				`Error message: "${error.message}"\nStack trace?:\n${
					error.stack ?? "None"
				}` +
				"Folderr Setup will now exit.";
			console.log(unknownError);
			process.exit();
		}
	}

	const owner = await core.db.findUser({ role: "superuser" });
	rl.write("You're not setup, lets fix that.");
	let username: string | undefined;
	let password: string | undefined;
	let email: string | undefined;
	await core.Utils.sleep(1000);

	if (!owner) {
		rl.write(
			"\nThis instance does not have an owner." +
				" The instance will not function without an owner.",
		);
		await core.Utils.sleep(1000);
		const statement =
			"\nPlease configure an owner account via the guided prompts.\n" +
			"We need a username, email, and password.\n";
		rl.write(statement);
		await core.Utils.sleep(1000);
		username = await askUsername(core);
		password = await askPassword(core);
		await core.Utils.sleep(1000);
		rl.write("\n");
		email = await askEmail(core);
		const passwordConfirm = await askPassword(core, true);
		if (passwordConfirm === password) {
			rl.write("Details saved\n");
		} else {
			rl.write(
				'Invalid password, closing setup. Retry with "npm run setup"',
			);
			rl.close();
			process.exit();
		}

		const confirm = await confirmDetails(username, email, password);
		if (confirm === "no") {
			rl.write('To retry, re-run "npm run setup"');
			rl.close();
			process.exit();
		}
	}

	if (!keysConfigured) {
		rl.write(
			"It appears you have not configured your authorization keys." +
				" Please follow the prompts to do so.\n",
		);
		const location = await getKeyLocation();
		const keys = await core.Utils.genKeyPair();
		let actualLocation = location;
		if (location === "internal") {
			actualLocation = join(process.cwd(), "internal/keys");
		}

		const actualPubKey = Buffer.from(keys.publicKey);
		const actualPrivateKey = Buffer.from(keys.privateKey);
		const newLocations = locations;
		newLocations.keyConfigured = true;
		await fs.writeFile(
			join(process.cwd(), "/internal/locations.json"),
			JSON.stringify(newLocations, null, 4),
		);
		if (location !== "none") {
			await fs.writeFile(
				`${actualLocation}/privateJWT.pem`,
				actualPrivateKey,
			);
		}

		console.log("Creating authorization keys");
		await core.db.createFolderr(actualPubKey);
		console.log("Authorization keys created\n");
		if (!username && !email && !password) {
			rl.close();
			process.exit();
		}
	}

	if (username && email && password) {
		// Through Better Auth, so the password hash lands in its accounts table. Without request
		// headers, createUser skips the admin permission check, which is what setup needs
		const auth = createAuth(core.connection, core.config, async () => true);
		const { user } = await auth.api.createUser({
			body: {
				email: normalizeInput(email),
				password,
				name: username,
				role: "superuser",
				// The username plugin only normalizes on its own endpoints, so do it here
				data: {
					username: normalizeInput(username),
					displayUsername: username,
				},
			},
		});
		const id = user.id;
		console.log(
			"Owner account created successfully. Information below.\n" +
				`User ID: ${id}\n` +
				`Username: ${username}\n` +
				`Email address: ${email}\n`,
		);
		rl.close();
		process.exit();
	}
	console.log(
		"We have determined that your Folderr instance is set up correctly. If you believe this is an error, submit an issue at https://github.com/Folderr/Folderr/issues or at https://folderr.discourse.group/c/issues/9",
	);
})();
