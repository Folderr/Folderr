# A simple plugin to softly delete a user from Better Auth

What it adds:
- User soft delete (`deletionRequestedAt`, and `deletedAt`)
- Session blocking for deleted users via the admin plugin
- Banning/deleting a user with an onUserDeletion hook that reverses the ban/delete if it fails. Does _not_ reverse the hook.
- Scrubbing user data (optional, on by default)
- Revocation of sessions on bans and deletes
- Linked accounts deleted on scrub
- Manual ability to scrub

## What this plugin changes from Better Auth

This plugin effectively replaces the following functionality from Better Auth:
- User deletion (user): core's `user.deleteUser` must stay disabled (it is by default)
- User deletion (admin): the admin plugin's `/admin/remove-user` stays installed and is answered with a 410 (`ENDPOINTS_REPLACED`)
- Banning (admin), only with `disableAdminBans`: `/admin/ban-user` is answered with a 410 (`BAN_ENDPOINT_REPLACED`)

It adds similar functionality to `auth.api.banUser`, that can also scrub the user

It also adds guards against the following:
- Setting a password on a user that is being/was removed
- Setting a role on a user that is being/was removed
- Unbanning a user that is being or was removed
- Prevents a user from being banned without the proper hierarchy
- Impersonating a user that is being/was removed
- Updating a user that is being/was removed

## Conventions followed

Although Better Auth makes it slightly harder to follow REST conventions for methods... we still manage to follow _its_ conventions
- Using HTTP 403 Forbidden where a user doesn't have sufficient permission (deleting own account as a protected user, deleting an account the user cannot delete)
- Using HTTP 409 Conflict when a user is being deleted/is deleting, or banned
- Using HTTP 410 GONE for endpoints that have been replaced (`BAN_ENDPOINT_REPLACED`, `ENDPOINTS_REPLACED`), and deleted users

## How it works

- A user submits a deletion request
- The user is marked as requesting a deletion at the current time, marked as banned, and with an appropriate ban reason (ex: `The user is deleted`)
- onUserDeletion is called
- If the result is false, the user is rolled back to its previous state
- The user is scrubbed from the database where applicable (signins deleted and such);
- onScrubUser is called for any other scrubbing your app may wish to do

## Depends on the following

- Admin plugin
- Better Auth
- Zod for body validation
- deleteUser should be disabled in Better Auth
- Your adapter's transactions, for the scrub to roll back on failure (see [Failures and transactions](#failures-and-transactions))

`better-auth`, `@better-auth/core`, `@better-auth/utils` and `zod` are peer dependencies.

## Schema

Added to the `user` model:
- `deletionRequestedAt` (date): set while the user is being deleted
- `deletedAt` (date): set once the user is scrubbed

Adds a `bannedEmail` model:
- `emailHash` (string, unique): HMAC-SHA256 of the normalized email
- `reason` (string, optional)
- `createdAt` (date)

Run migrations after adding the plugin.
Rename fields or the model with the `schema` option, like the first-party Better Auth plugins.

## A warning

Deleting or permanently banning a user from this plugin will irrevocably destroy their account if the scrubUser function is enabled and succeeds
If onUserDeletion does permanent changes, you will be _**unable to recover the data**_

## Installation

```sh
npm install @folderr-dev/better-auth-soft-deletions
```

## Options

| Option                        | Type                                      | Default                      |                                                            |
| ----------------------------- | ----------------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `onUserDeletion`              | `(id, username?) => Promise<boolean>`     | required                     | Your apps deletion. `false` or a throw rolls the user back |
| `canDeleteSelf`               | `(role) => boolean`                       | required                     |                                                            |
| `canDeleteRole`               | `({ actorRole, targetRole? }) => boolean` | required                     | No `targetRole`: may this role delete users at all?        |
| `deletionMessage`             | `string`                                  | `"User deletion success"`    |                                                            |
| `bannedMessage`               | `string`                                  | `"The user has been banned"` |                                                            |
| `disableAdminBans`            | `boolean`                                 | `false`                      | Answers the admin plugin's `/admin/ban-user` with 410      |
| `scrubUser.enabled`           | `boolean`                                 | `true`                       |                                                            |
| `scrubUser.state`             | `"immediate" \| "deferred"`               | `"immediate"`                | Deferred: your app calls `auth.api.scrubUser`              |
| `scrubUser.onScrubUser`       | `(id) => Promise<boolean>`                | —                            | Your own cleanup. Must be safe to run twice                |
| `bannedEmails.secret`         | `string`                                  | Better Auth's `secret`       | Set your own; changing it empties the list                 |
| `bannedEmails.normalizeEmail` | `(email) => string`                       | trim + lowercase             |                                                            |
| `schema`                      |                                           |                              | Field and model renames                                    |

## Server Setup & Usage

```ts
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { softUserDeletion } from "@folderr-dev/better-auth-soft-deletions";

export const auth = betterAuth({
	plugins: [
		admin(), // Depended on for certain functions related to banning and role checks
		softUserDeletion({
			onUserDeletion: async (userid: string, username?: string) => { /** Your function here */ return true }, // Required, false rolls the deletion/ban back
			canDeleteRole: (options: { actorRole: string, targetRole?: string }) => { /** Your hierarchy check here */ }, // Required, without `targetRole`: may this role delete users **at all**?
			canDeleteSelf: (role: string) => { /** Perhaps always return true? */ }, // Required
			bannedMessage: "User was successfully banned and files have started deletion",
			scrubUser: {
				enabled: true, // default to true
				onScrubUser: async () => true, // No-op. Good for deleting things like API keys.
				state: "deferred" // Don't immediately scrub the user, let your app call `auth.api.scrubUser`
			}
		})
	]
});

// USAGE - SERVER
// The HTTP endpoints need a fresh session

auth.api.softDeleteUser({ headers }); // Called from the same session / POST /api/auth/soft-delete-user

auth.api.softRemoveUser({body: { userId: string, reason: string }, headers}); // Called from an admin session / POST /api/auth/admin/soft-remove-user
auth.api.softBanUser({ body: { userId: string, reason: string, banExpiresIn?: number }, headers}); // Called from an admin session / POST /api/auth/admin/soft-ban-user
// banExpiresIn is time in seconds

// Specialty, only from the server: no route, no session needed
auth.api.scrubUser({ body: { userId: string, banned?: boolean } });
```

## Client Setup & Usage

```js
import { createAuthClient } from "better-auth/client"; // Vanilla Better Auth client, or your framework's client
import { softUserDeletionClient } from "@folderr-dev/better-auth-soft-deletions/client"

export const authClient = createAuthClient({
	baseURL: "http://localhost:8888",
	plugins: [softUserDeletionClient()]
});

// USAGE
// All endpoints need a fresh session
authClient.softDeleteUser();

// Admin usage
authClient.admin.softRemoveUser({ userId: string, reason: string });
authClient.admin.softBanUser({ userId: string, reason: string, banExpiresIn?: number });
// banExpiresIn is time in seconds
```

## Banned emails

A permanent ban (`softBanUser` without `banExpiresIn`) stores a keyed hash of the user's email, never the
email itself. The email is refused wherever a user may be created or an email changed: sign-up,
OAuth, admin-created users, invites and email changes.
- With `emailAndPassword.requireEmailVerification`, sign-up answers a banned email exactly like an
  existing one, so it can't be used to check who was banned
- The hash is written when the permanent ban goes through, and again inside the scrub's
  transaction before the email is removed, so an email is never both gone and unblocked
- Self-deletion and admin removal don't ban the email so those users can sign back up
- Set `bannedEmails.secret` to its own secret. If it changes, every existing entry stops matching

## Example of scrubbed users

```js
{ // Deleted user
	// Sets username, displayUsername, and image to null
	// sets emailVerified to false
	// deletes linked accounts, sessions, and verification rows
	name: "Deleted user",
	email: "deleted.<id>@deleted.invalid", // `.invalid` is a special TLD
	banReason: "This user is deleted",
}

{ // Banned user
	name: "Banned user",
	email: "banned.<id>@banned.invalid",
	banReason: "This user is banned"
}
```

## Error codes

| Code                                                                 | Status | When                                                 |
| -------------------------------------------------------------------- | ------ | ---------------------------------------------------- |
| `USER_ALREADY_DELETING`                                              | 409    | The user is already being deleted                    |
| `USER_ALREADY_BANNED`                                                | 409    | The user is already permanently banned               |
| `USER_NOT_DELETING`                                                  | 409    | `scrubUser` on a user that isn't being deleted       |
| `USER_DELETED`                                                       | 410    | The user was deleted (scrubbed)                      |
| `ENDPOINTS_REPLACED` / `BAN_ENDPOINT_REPLACED`                       | 410    | The admin plugin's remove or ban route               |
| `EMAIL_BANNED`                                                       | 403    | Creating a user or changing an email to a banned one |
| `CANNOT_DELETE_SELF` / `CANNOT_DELETE_USER` / `CANNOT_BAN_USER`      | 403    | Role checks                                          |
| `YOU_ARE_NOT_ALLOWED_TO_DELETE_USERS` / `YOU_CANNOT_REMOVE_YOURSELF` | 403    | Same keys as the admin plugin's                      |
| `SCRUBBING_DISABLED`                                                 | 400    | `scrubUser` with scrubbing off                       |

## Failures and transactions

- If `onUserDeletion` fails, the users ban and markers are rolled back and the request answers 500.
  Anything `onUserDeletion` already did is _not_ undone
- The scrub runs in one transaction. Your adapter must support them for it to roll back
  (Drizzle: `drizzleAdapter(db, { transaction: true })`); otherwise its writes apply one by one
- A failed scrub is logged and the request still succeeds: the user stays banned and marked as
  deleting. Find them and finish
  the scrub with `auth.api.scrubUser({ body: { userId, banned } })`

## Limitations

- Deletions can't be undone once `onUserDeletion` has run
- `canDeleteRole` receives the raw `role` string; split comma-separated roles yourself
- The role check covers `/admin/ban-user` and this plugin's routes; other admin plugin routes
  use the admin plugin's own permissions
- For deferred scrubs, pass `banned: true` for permanently banned users

## License

Copyright (c) Folderr contributors 2026

This plugin is licensed MIT. See [LICENSE](./LICENSE).
