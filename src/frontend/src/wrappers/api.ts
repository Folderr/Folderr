import * as Sentry from "@sentry/vue";
import type { AccountReturn } from "../../../types/user.js";

type GenericFetchReturn<T = void> =
	| {
			error: string | Error;
			success: false;
			response?: Response;
			output: undefined;
	  }
	| { error: undefined; success: true; response?: Response; output?: T };

type UserReturn =
	| { error: string | Error; user: undefined }
	| { error: undefined; user: AccountReturn };

function genericCatch<T>(error: unknown): GenericFetchReturn<T> {
	Sentry.captureException(error);
	if (
		error instanceof Error &&
		error.message === "Failed to fetch" &&
		import.meta.env.DEV
	) {
		console.log(
			`DEBUG Error Name: ${error.name}\nDEBUG Error: ${error.message}`,
		);
		console.log(error);
	}

	console.log(error);

	return {
		error: "An unknown error occurred",
		success: false,
		output: undefined,
	};
}

export async function fetchUser(): Promise<UserReturn> {
	try {
		const response = await fetch("/api/account");
		if (response.status === 401 || response.status === 400) {
			return { error: "Unauthorized", user: undefined };
		}

		if (!/2\d{2}/.test(response.status.toString())) {
			return { error: "Request failed", user: undefined };
		}

		const output: { code: number; message: AccountReturn } =
			await response.json();
		return { error: undefined, user: output.message };
	} catch (error: unknown) {
		if (
			error instanceof Error &&
			error.message === "Failed to fetch" &&
			import.meta.env.DEV
		) {
			console.log(
				`DEBUG Error Name: ${error.name}\nDEBUG Error: ${error.message}`,
			);
		}

		return { error: "An unknown error occurred", user: undefined };
	}
}

type PrivacyUpdateOptions = {
	dataCollection: boolean;
};

export async function updatePrivacy(
	info: PrivacyUpdateOptions,
): Promise<GenericFetchReturn> {
	try {
		const response = await fetch("/api/account", {
			method: "PATCH",
			body: JSON.stringify({ privacy: info }),
			headers: {
				Accept: "application/json",
				"Content-Type": "application/json",
			},
			credentials: "same-origin",
		});

		if (/2\d{2}/.test(response.status.toString())) {
			return { error: undefined, success: true };
		}

		if (response.status === 401) {
			// e.g. "Changing your password needs your current password"
			const output: { message: string; code: number } | undefined =
				await response.json().catch(() => undefined);
			return {
				error: output?.message ?? "Unauthorized",
				success: false,
				output: undefined,
			};
		}

		if (response.status === 400) {
			const output: { message: string; code: number } | undefined =
				await response.json();
			return {
				error: output?.message ?? "Bad Request",
				success: false,
				output: undefined,
			};
		}

		if (response.status === 501) {
			const output: { message: string; code: number } | undefined =
				await response.json();
			return {
				error:
					output?.message ??
					"Method, resource, or action not implemented",
				success: false,
				output: undefined,
			};
		}

		if (import.meta.env.DEV) {
			console.log("DEBUG Response from API/Update Account Password");
			console.log(response);
		}

		return {
			error: "Unknown Response",
			success: false,
			response,
			output: undefined,
		};
	} catch (error: unknown) {
		return genericCatch(error);
	}
}

export async function uploadFile(
	data: FormData,
): Promise<GenericFetchReturn<string>> {
	try {
		const response = await fetch("/api/file", {
			method: "POST",
			credentials: "same-origin",
			body: data,
		});

		console.log(response.headers.get("content-type"));

		if (/2\d{2}/.test(response.status.toString())) {
			return {
				error: undefined,
				success: true,
				output: await response.text(),
			};
		}

		const body: { code: number; message: string } | undefined =
			await response.json();
		if (response.status === 500) {
			return {
				error: body?.message ?? "An internal server error occurred",
				success: false,
				response,
				output: undefined,
			};
		}

		if (response.status === 401) {
			return {
				error: body?.message ?? "Unauthorized",
				success: false,
				response,
				output: undefined,
			};
		}

		if (response.status === 400) {
			return {
				error: body?.message ?? "Bad Request",
				success: false,
				response,
				output: undefined,
			};
		}

		console.log("what");
		return {
			error: body?.message ?? "An unknown error occurred",
			success: false,
			response,
			output: undefined,
		};
	} catch (error: unknown) {
		return genericCatch(error);
	}
}

export async function shortenLink(
	url: URL,
): Promise<GenericFetchReturn<string>> {
	try {
		const response = await fetch("/api/link", {
			method: "POST",
			credentials: "same-origin",
			body: JSON.stringify({ url }),
			headers: {
				"Content-Type": "application/json",
			},
		});

		console.log(response.headers.get("content-type"));

		if (/2\d{2}/.test(response.status.toString())) {
			return {
				error: undefined,
				success: true,
				output: await response.text(),
			};
		}

		const body: { code: number; message: string } | undefined =
			await response.json();
		if (response.status === 500) {
			return {
				error: body?.message ?? "An internal server error occurred",
				success: false,
				response,
				output: undefined,
			};
		}

		if (response.status === 404 || response.status === 406) {
			return {
				error: body?.message ?? "URL Not Accepted",
				success: false,
				response,
				output: undefined,
			};
		}

		if (response.status === 401) {
			return {
				error: body?.message ?? "Unauthorized",
				success: false,
				response,
				output: undefined,
			};
		}

		if (response.status === 400) {
			return {
				error: body?.message ?? "Bad Request",
				success: false,
				response,
				output: undefined,
			};
		}

		console.log(response.status);

		return {
			error: body?.message ?? "An unknown error occurred",
			success: false,
			response,
			output: undefined,
		};
	} catch (error: unknown) {
		return genericCatch(error);
	}
}
