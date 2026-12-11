---
title: Consistency with Better Auth and its plugins
description: Where better-auth-nostr follows the conventions of Better Auth core and its official plugins, where it differs, and what each open pull request changes about that.
---

An audit of `main` at `97a1dcb` (0.8.0) and of the ten pull requests open on 9 December 2026, against Better Auth `v1.7.30`, the latest stable release tag that day (`v1.8.0-beta.13` is newer but a pre-release). The plugins compared are passkey and SIWE, the two closest analogues, plus anonymous, magic-link, username, two-factor, phone-number, email-otp, generic-oauth, organization, admin and last-login-method.

"Ours" paths are relative to this repository; "upstream" paths are relative to the Better Auth repository at that tag. Severity is `major` for a difference a Better Auth user would trip over or that weakens a guarantee upstream gives, `minor` for a naming or shape difference with a cheap fix, and `info` for a deliberate difference that should stay.

## Summary

- 6 major findings on `main`. Four of them are fixed by open pull requests: the sign-in path (H1) by #78, and the sign-up options (O1), the schema option (O2) and the placeholder email (O3) by #79.
- The other two have no pull request yet: linking a key needs only a plain session (H2), and `fetchOptions` can replace the NIP-98 `Authorization` header, a client bug rather than a naming matter (H4).
- 15 minor findings, 3 of them fixed by #79 or #82, and 4 deliberate differences marked `info`.
- Of the ten open pull requests, six are compliant and four have minor findings. None has a major one.

## Findings on main

### Errors and messages

| ID | Area | Ours | Upstream | Severity | Fix |
| --- | --- | --- | --- | --- | --- |
| E1 | Error code keys | Every key carries the plugin prefix, `NOSTR_INVALID_NONCE` and so on (`src/error-codes.ts:10-33`). | Keys have no prefix inside `<PLUGIN>_ERROR_CODES`: `PASSKEY_NOT_FOUND`, `USER_NOT_FOUND` (`packages/passkey/src/error-codes.ts:3-23`), `INVALID_CODE` (`packages/better-auth/src/plugins/two-factor/error-code.ts:3-19`). | info | Keep. The codes are public API, and upstream's unprefixed keys collide once merged into `authClient.$ERROR_CODES` (passkey's `USER_NOT_FOUND` at `error-codes.ts:13` shadows core's). Say so in `docs/reference.md`. |
| E2 | Removing the last credential | Own code `NOSTR_CANNOT_REMOVE_LAST_PUBKEY`, 400 (`src/routes.ts:672-680`, `src/error-codes.ts:21-22`). | Core answers the same rule, `allowUnlinkingAll` included, with `FAILED_TO_UNLINK_LAST_ACCOUNT` (`packages/better-auth/src/api/routes/account.ts:524-528`, `packages/core/src/error/codes.ts:45`). | minor | At 1.0, throw `BASE_ERROR_CODES.FAILED_TO_UNLINK_LAST_ACCOUNT`, so an app handles one code for `unlinkAccount` and `removePubkey`. Until then keep the code and name the core one beside it in the reference. |
| E3 | Invalid `getNonce` result | `throw new BetterAuthError(...)` inside the endpoint, so the response is an uncoded 500 (`src/routes.ts:387-391`). | SIWE answers `APIError` 500 with a code, `SIWE_INVALID_NONCE` (`packages/better-auth/src/plugins/siwe/index.ts:75-82`). | minor | Throw `APIError.from("INTERNAL_SERVER_ERROR", …)` with a new code, for example `NOSTR_INVALID_NONCE_GENERATOR`, and log the detail. |
| E4 | Unknown client-side error | `NOSTR_UNKNOWN_ERROR` is reported as 400 `BAD_REQUEST` (`src/client.ts:58-72`). | The passkey client reports its unknown error as 500 `INTERNAL_SERVER_ERROR` and keeps 400 for a failed ceremony (`packages/passkey/src/client.ts:276-297`). | minor | 500 `INTERNAL_SERVER_ERROR` for `NOSTR_UNKNOWN_ERROR`; 400 stays for the signer codes and 408 for the timeout. |
| E5 | Message wording | Two messages read like code or a to-do list: `NOSTR_NO_SIGNER` (`src/error-codes.ts:23-24`) and `NOSTR_RELAYS_NOT_CONFIGURED`, "getProfile needs nostrClient({ relays })" (`src/error-codes.ts:31`). | Messages are sentences, also for configuration mistakes: `ORIGIN_NOT_CONFIGURED` (`packages/passkey/src/error-codes.ts:4-5`). | minor | Reword as sentences, for example "No signer is available. Pass `signer` or `nsec`, or install a NIP-07 extension." The reference says messages are not API, so this is not breaking. |

### Options, schema and naming

| ID | Area | Ours | Upstream | Severity | Fix |
| --- | --- | --- | --- | --- | --- |
| O1 | Turning sign-up off | `disableSignUp` exists but does nothing, and `disableImplicitSignUp` rejects every unknown key (`src/types.ts:40-52`, `src/routes.ts:430-436`). | `disableSignUp` is the option that rejects new users (`packages/better-auth/src/plugins/magic-link/index.ts:60-65`, used at `434-462`). `disableImplicitSignUp` means something else: sign-up only when the call passes `requestSignUp` (`packages/better-auth/src/plugins/generic-oauth/types.ts:234-242`). | major | #79: `disableSignUp` works, `disableImplicitSignUp` becomes a deprecated alias. |
| O2 | Renaming the model and columns | Top-level `modelName` and `fields` options, mapped by hand to `fieldName` (`src/types.ts:53-58`, `src/types.ts:79-86`, `src/index.ts:77-112`). | One `schema` option typed `InferOptionSchema<typeof schema>`, applied with `mergeSchema` (`packages/passkey/src/types.ts:152-155`, `packages/passkey/src/index.ts:103`, `packages/better-auth/src/plugins/siwe/index.ts:42` and `104`, `packages/better-auth/src/db/schema.ts:279-321`). | major | #79: `schema: { nostrPubkey: { modelName, fields } }` through `mergeSchema`, the old options deprecated. |
| O3 | Email of a user without one | `npub1…@nostr.local` (`src/routes.ts:305-307`). `.local` is the mDNS zone. | `createPlaceholderEmail({ identifier, namespace })`, giving `<identifier>@<namespace>.placeholder.invalid` (`packages/core/src/utils/email.ts:6` and `24-36`), used by SIWE (`packages/better-auth/src/plugins/siwe/index.ts:307-312`) and anonymous (`packages/better-auth/src/plugins/anonymous/index.ts:111`). | major | #79 switches the default. Existing users keep the address they have; the upgrade guide should say that both forms exist after the upgrade. |
| O4 | Durations | Milliseconds, with an `Ms` suffix: `nonceTtlMs` (`src/types.ts:59-64`) and `relayTimeoutMs` (`src/types.ts:16-21`). | Seconds, named `expiresIn` (`packages/better-auth/src/plugins/magic-link/index.ts:30-34`, `packages/better-auth/src/plugins/phone-number/types.ts:64`, `packages/better-auth/src/plugins/email-otp/types.ts:40`). | minor | At 1.0, add `nonceExpiresIn` in seconds and deprecate `nonceTtlMs`. Keep `relayTimeoutMs` and the signer timeouts in milliseconds: they are network timeouts, with no upstream option to match. |
| O5 | `version` on the plugin objects | Neither plugin object has one (`src/index.ts:32-33`, `src/client.ts:311-312`). | `version: PACKAGE_VERSION` on server and client (`packages/passkey/src/index.ts:74-75`, `packages/passkey/src/client.ts:326-327`, `packages/better-auth/src/plugins/siwe/index.ts:102-103`). | minor | #79 adds both. |
| O6 | `options` on the server plugin | Not returned (`src/index.ts:31-123`). | Every plugin returns the options it was created with, so other plugins and `ctx.context.getPlugin` can read them (`packages/passkey/src/index.ts:105`, `packages/better-auth/src/plugins/siwe/index.ts:476`, `packages/better-auth/src/plugins/magic-link/index.ts:514`; the field is `packages/core/src/types/plugin.ts:142`). | minor | Add `options` to the returned object. No pull request does this yet; it fits #79. |
| O7 | Plugin registry type | No `BetterAuthPluginRegistry` augmentation (`src/index.ts:126-127`). | `declare module "@better-auth/core"` with `{ creator: typeof plugin }` (`packages/passkey/src/index.ts:22-28`, `packages/better-auth/src/plugins/siwe/index.ts:27-33`). | minor | #79 adds it. |
| O8 | `$Infer` key | `$Infer: { Nostr: NostrPubkey }` (`src/client.ts:292`), named after the deprecated alias type (`src/types.ts:136-137`). | The key is the model's type name: `$Infer: { Passkey: Passkey }` (`packages/passkey/src/client.ts:317-319`). | minor | Add `NostrPubkey` to `$Infer` and keep `Nostr` as a deprecated key until 1.0. |
| O9 | Rate limit option | One entry per endpoint: `rateLimit: { nonce, login, addPubkey }` (`src/types.ts:97-106`, `src/index.ts:21-25` and `114-120`). | One `{ window, max }` for the plugin (`packages/better-auth/src/plugins/magic-link/index.ts:66-79` and `502-513`). | info | Keep: three endpoints with different costs need three limits. The defaults already follow upstream: sign-in 3 per 10 s is core's sign-in rule (`packages/better-auth/src/api/rate-limiter/index.ts:440-453`) and two-factor's (`packages/better-auth/src/plugins/two-factor/index.ts:672-678`). |
| O10 | Email generator name | `generateEmail(npub, pubkey)` (`src/types.ts:72-78`). | `generateRandomEmail()` and `emailDomainName` (`packages/better-auth/src/plugins/anonymous/types.ts:19-23` and `62-67`), `emailDomainName` alone in SIWE (`packages/better-auth/src/plugins/siwe/index.ts:37`). | info | Keep the name: the address is derived from the key, not random. Adding `emailDomainName` would let an app choose the domain the way SIWE users expect; optional. |

### Hooks, endpoints, client and docs

| ID | Area | Ours | Upstream | Severity | Fix |
| --- | --- | --- | --- | --- | --- |
| H1 | Sign-in path and endpoint key | `POST /nostr/login`, key `loginNostr` (`src/endpoints.ts:4`, `src/index.ts:70`). | `POST /sign-in/<method>`, key `signIn<Method>`: `/sign-in/anonymous` (`packages/better-auth/src/plugins/anonymous/index.ts:123`), `signInMagicLink` at `/sign-in/magic-link` (`packages/better-auth/src/plugins/magic-link/index.ts:228-229`), `/sign-in/username` (`packages/better-auth/src/plugins/username/index.ts:391`), `/sign-in/phone-number` (`packages/better-auth/src/plugins/phone-number/routes.ts:66`), `/sign-in/email-otp` (`packages/better-auth/src/plugins/email-otp/routes.ts:595`). Core and other plugins key behaviour off the prefix: the sign-in rate rule (`packages/better-auth/src/api/rate-limiter/index.ts:440-453`) and the anonymous plugin's account-linking hook (`packages/better-auth/src/plugins/anonymous/index.ts:338-348`). | major | #78: `/sign-in/nostr` with key `signInNostr`, `/nostr/login` kept as a deprecated alias. |
| H2 | Session needed to link a key | `/nostr/add-pubkey` uses `sessionMiddleware` alone (`src/routes.ts:490`), so a session read from the cookie cache is enough and its age does not matter. | Adding a credential needs an authoritative and fresh session: passkey registration uses `[sensitiveSessionMiddleware, freshSessionMiddleware]` (`packages/passkey/src/routes.ts:221-222` and `645-646`), `/link-social` uses `sensitiveSessionMiddleware` (`packages/better-auth/src/api/routes/account.ts:220`); the middlewares are at `packages/better-auth/src/api/routes/session.ts:567` and `604`. | major | `use: [sensitiveSessionMiddleware, freshSessionMiddleware]` on `addPubkey`. A stale session then answers 403 `SESSION_NOT_FRESH`, so this is a behaviour change for 0.x minor notes. Check that `sensitiveSessionMiddleware` is exported by the oldest supported Better Auth (1.7.0); no pull request does this yet, and #77's threat model lists it as a known risk. |
| H3 | Sign-in response | `{ session, user }` with the rows as stored (`src/routes.ts:481`). | The user goes through `parseUserOutput`, which drops fields marked `returned: false`, and the response carries `token` (`packages/better-auth/src/api/routes/sign-in.ts:643-651`, `packages/better-auth/src/plugins/anonymous/index.ts:202`, `packages/better-auth/src/plugins/magic-link/index.ts:489-493`). Passkey still returns the raw rows at this tag (`packages/passkey/src/routes.ts:1076-1084`). | minor | Return `parseUserOutput(ctx.context.options, user)` and `parseSessionOutput(ctx.context.options, session)`, both exported from `better-auth/db` (`packages/better-auth/src/db/schema.ts:60` and `118`). Adding a top-level `token` is optional and additive. |
| H4 | `fetchOptions` on the client actions | Spread last, after `headers` and `body`, so a caller's `fetchOptions.headers` replaces the NIP-98 `Authorization` header and `fetchOptions.body` the nonce (`src/client.ts:211-216` and `235-239`). Typed `BetterFetchOption` (`src/client.ts:10`, `203`). | Caller options are spread first and the action's own `body` and `method` after them (`packages/passkey/src/client.ts:98-106` and `217-231`). Typed `ClientFetchOption` from `@better-auth/core` (`packages/passkey/src/client.ts:1-5` and `54`). | major | Spread `fetchOptions` first, then merge headers so `authorization` always wins, then `method` and `body`. Type the parameter `ClientFetchOption`. Add a test that passes `fetchOptions.headers`. |
| H5 | Query atom for the key list | The client has no `getAtoms` or `atomListeners` (`src/client.ts:311-329`); a key list goes stale after add, rename or remove. | `listPasskeys` atom through `useAuthQuery`, refreshed by `atomListeners` on the mutating paths and `/sign-out` (`packages/passkey/src/client.ts:334-368`). | minor | #82 adds `listPubkeys` and the listeners. |
| H6 | Ownership check | A helper, `findOwnPubkey`, in each handler (`src/routes.ts:559-574`). | The `requireResourceOwnership` middleware (`packages/passkey/src/routes.ts:1183-1191` and `1259-1270`, defined at `packages/better-auth/src/api/middlewares/authorization.ts:16`, exported from `packages/better-auth/src/api/middlewares/index.ts:1`). | minor | Use the middleware with `notFoundError: NOSTR_PUBKEY_NOT_FOUND` if the oldest supported Better Auth exports it. Keep the current answer, 404 for a missing key and for someone else's alike. |
| H7 | Endpoint keys and operation ids | Keys without the plugin's name, `addPubkey`, `listPubkeys`, `updatePubkey`, `removePubkey` (`src/index.ts:71-74`), while their OpenAPI ids have it, `addNostrPubkey`, `listNostrPubkeys` (`src/routes.ts:497`, `584`, `620`, `649`). | The key names the plugin's noun and is what `auth.api` exposes: `listPasskeys`, `deletePasskey`, `updatePasskey` (`packages/passkey/src/index.ts:99-101`), `getSiweNonce` (`packages/better-auth/src/plugins/siwe/index.ts:106`). | minor | Leave the keys (renaming `auth.api.addPubkey` is breaking for little gain) and make each `operationId` equal its key, or decide the rename for 1.0 in one go with E2 and O4. |
| H8 | Body schemas | Validation messages as strings (`src/routes.ts:358-360`, `409`, `492`) and no `trim()` on `name` (`src/routes.ts:493`, `616`); most responses have no OpenAPI schema (`src/routes.ts:411-421`). | Fields described with `.meta({ description })`, names trimmed (`packages/passkey/src/routes.ts:1157-1161` and `1230-1237`); response schemas given (`packages/passkey/src/routes.ts:1116-1143`). | minor | Add `.meta({ description })` and `.trim()` on `name`; add response schemas for `listPubkeys`, `addPubkey` and `updatePubkey`. |
| H9 | Other plugins that look at the sign-in path | `docs/guide.md:215-217` covers two-factor only. | last-login-method resolves the method from the path and knows no Nostr path (`packages/better-auth/src/plugins/last-login-method/index.ts:81-96`); it needs `customResolveMethod` (`packages/better-auth/src/plugins/last-login-method/index.ts:101-105`). | minor | Add a paragraph and the three-line `customResolveMethod` recipe to the guide's "Other Better Auth plugins" section. |
| H10 | Tests layout | A top-level `tests/` directory with its own `createTestAuth` over `betterAuth` and `memoryAdapter` (`tests/helpers.ts:3-4` and `18-27`). | Tests sit beside the source and build the instance with `getTestInstance` from `better-auth/test` (`packages/passkey/src/passkey.test.ts:5` and `62`, `packages/better-auth/src/plugins/siwe/siwe.test.ts:2` and `46`). | info | Keep the layout; it is a single-package repository. `getTestInstance` would remove part of `tests/helpers.ts` and is worth a try when the helpers are next touched. |

## What already matches

These were checked and need no change.

- Plugin `id` `"nostr"` on server and client, like `"siwe"` and `"passkey"` (`src/index.ts:33`, `src/client.ts:312`; `packages/better-auth/src/plugins/siwe/index.ts:102`).
- `$ERROR_CODES` on both plugins, built with `defineErrorCodes` (`src/index.ts:122`, `src/client.ts:328`; `packages/passkey/src/index.ts:104`, `packages/passkey/src/client.ts:369`).
- Database hooks installed from `init` (`src/index.ts:35-66`), as the admin plugin does (`packages/better-auth/src/plugins/admin/admin.ts:77`).
- An `account` row per key with `providerId` and `accountId`, and `createUser(…, { method })` (`src/routes.ts:128-133`, `317-320`; `packages/better-auth/src/plugins/siwe/index.ts:354-383`).
- Nonces in the `verification` table under a `nostr:` prefix, consumed atomically, capped to the 255-character identifier (`src/routes.ts:42-44`, `62-65`; `packages/better-auth/src/plugins/siwe/index.ts:50-56`, `157-160`), and `/nostr/nonce` beside `/siwe/nonce` (`packages/better-auth/src/plugins/siwe/index.ts:106`).
- `getNonce`, `mapProfileToUser` and `overrideUserInfoOnSignIn` carry upstream's names (`packages/better-auth/src/plugins/siwe/index.ts:39`, `packages/better-auth/src/plugins/generic-oauth/types.ts:192-196`, `packages/better-auth/src/plugins/one-tap/index.ts:224`).
- A refused session is 401 `FAILED_TO_CREATE_SESSION`, as in core's email sign-in (`src/routes.ts:472-476`; `packages/better-auth/src/api/routes/sign-in.ts:622-627`).
- `removePubkey` needs a fresh session and honours `allowUnlinkingAll`, as `/unlink-account` does (`src/routes.ts:645`, `672-674`; `packages/better-auth/src/api/routes/account.ts:493`, `524`).
- Schema field names and types line up with passkey's: `name`, `publicKey`, `userId` with a reference to `user.id` and an index, `createdAt` (`src/index.ts:80-104`; `packages/passkey/src/schema.ts:6-22`, `44-47`).
- Client plugin shape: `$InferServerPlugin`, `getActions`, `pathMethods`, actions under `signIn.nostr` and `nostr.*`, the `{ data, error }` result with 400 `BAD_REQUEST` for a failed signing, and `$sessionSignal` after sign-in (`src/client.ts:219`, `289-293`, `314-326`; `packages/passkey/src/client.ts:82-92`, `108`, `301-320`).
- Docs layout of the landing page: Installation, Usage, Schema, Options (`docs/index.mdx:14`, `98`, `151`, `169`; `docs/content/docs/plugins/passkey.mdx:11`, `132`, `381`, `455`).

## Open pull requests

#78 is based on `main`; #79 is stacked on #78; #80, #81 and #85 are stacked on #79. #77, #82, #83 and #84 are based on `main`.

### #77 docs: add a security policy and a threat model

Verdict: **compliant.**

Adds `SECURITY.md` and `docs/threat-model.md`; no code. Nothing in it contradicts upstream. Two notes for after the stack merges:

- The threat model names `disableImplicitSignUp` (lines 39, 71, 78); once #79 is in, it should read `disableSignUp`.
- Its known-risk entry "Linking a key needs a session, not a fresh one" (line 122) is finding H2. When H2 is fixed, the entry goes.

### #78 feat: sign in at POST /sign-in/nostr, keep /nostr/login as a deprecated alias

Verdict: **compliant.** Fixes H1.

- Path and key now follow upstream: `/sign-in/nostr`, `signInNostr` (`packages/better-auth/src/plugins/magic-link/index.ts:228-229`).
- The deprecated alias has a precedent in SIWE, which serves `/siwe/nonce` and `/siwe/get-nonce` from one handler (`packages/better-auth/src/plugins/siwe/index.ts:106-107`).
- Hiding `signInNostr` from `$InferServerPlugin` is right: the inferred `authClient.signIn.nostr` would otherwise clash with the action of the same name, which takes a signer.
- The new reference sentence about the anonymous plugin is accurate (`packages/better-auth/src/plugins/anonymous/index.ts:338-348`).
- Not in scope but worth doing here since the handler is being moved: H3 (`parseUserOutput`) and H9 (the last-login-method recipe, which should name `/sign-in/nostr`).

### #79 feat!: standard schema option, a working disableSignUp and Better Auth's placeholder email

Verdict: **minor.** Fixes O1, O2, O3, O5 and O7.

- `schema` through `mergeSchema`, `disableSignUp`, `createPlaceholderEmail`, `version` and the registry augmentation all match upstream as cited in the table.
- Missing: `options` on the returned plugin object (O6). This is the pull request it belongs in.
- `src/schema.ts` sets `modelName: "nostrPubkey"` in the base schema; upstream base schemas leave it out and let the key name the model (`packages/passkey/src/schema.ts:3-5`). Harmless, but removing it makes the override path the only place a model name appears.
- The comment "`mergeSchema` renames in place" is no longer true at v1.7.30, which copies (`packages/better-auth/src/db/schema.ts:299-301`). The factory is still the safe choice across the `^1.7.0` range; reword the comment to say that.
- `disableSignUp` answers `NOSTR_PUBKEY_NOT_REGISTERED`. That keeps the code stable across the rename, which is the right call.

### #80 feat!: require relays in createNostrConnectSession

Verdict: **compliant.**

Client-side signer API with no upstream counterpart. The `console.warn` deprecation at construction follows magic-link's (`packages/better-auth/src/plugins/magic-link/index.ts:38-43` and `189-191`).

### #81 feat: allowSignUp callback to decide which new pubkeys get an account

Verdict: **minor.**

- Upstream has no `allowSignUp`; the nearest callbacks all receive the endpoint context: passkey's `resolveUser({ ctx, context })` and `afterVerification({ ctx, … })` (`packages/passkey/src/types.ts:61-66`, `77-85`), magic-link's `sendMagicLink(data, ctx)` (`packages/better-auth/src/plugins/magic-link/index.ts:51-59`), anonymous's `generateName(ctx)` (`packages/better-auth/src/plugins/anonymous/types.ts:50-60`). #81 passes `request` inside the candidate instead. Fix: `allowSignUp(candidate, ctx)` with `ctx: GenericEndpointContext`, and drop `request` from `NostrSignUpCandidate`; `ctx.request` and `ctx.headers` are then available the upstream way.
- The code `NOSTR_SIGN_UP_DISABLED` with the message "Sign-up is not allowed for this pubkey" reads as if `disableSignUp` produced it, but that option answers `NOSTR_PUBKEY_NOT_REGISTERED`. Fix: name it `NOSTR_SIGN_UP_NOT_ALLOWED`, or document the pair side by side in the reference.
- Its profile-lookup refactor (`lookupProfile`) overlaps #85's (`loadProfile`): the same change under two names, so whichever merges second must rebase onto the first's helper.

### #82 feat(client): add a listPubkeys query atom refreshed by atomListeners

Verdict: **minor.** Fixes H5.

- The atom, `useAuthQuery` and the listener paths mirror passkey's (`packages/passkey/src/client.ts:334-368`).
- `nanostores` is imported but not declared. Passkey declares it as a peer dependency (`packages/passkey/package.json:71-77`); here it resolves only because Better Auth installs it, which fails under strict installs (pnpm, Yarn PnP). Fix: add `nanostores` to `peerDependencies` and `devDependencies`.
- The atom is typed `NostrPubkey[]`, but `/nostr/list-pubkeys` returns `{ id, publicKey, npub, name, createdAt, lastUsedAt }` (`src/routes.ts:596-603`): `npub` is missing from the type and `userId` is not in the data. Fix: export a `NostrPubkeyListItem` type and use it for the atom and the action.
- The `$sessionSignal` listener names `NOSTR_PATHS.login`; after #78 that constant is `/sign-in/nostr`, so the rebase is mechanical, but the legacy path should not be added.

### #83 feat(signer): add RemoteNostrSigner.logout() to revoke the NIP-46 session

Verdict: **compliant.**

Signer-only; no upstream surface. `logout(timeoutMs)` keeps the package's millisecond convention (O4).

### #84 feat(client): wait for a NIP-07 extension that injects late

Verdict: **compliant.**

Client-only. `extensionWaitMs` follows the package's naming, and `NOSTR_NO_SIGNER` keeps its code and its 400. If E5 rewords that message, do it after this merges to avoid a conflict in `scripts/docs/error-codes.ts`.

### #85 feat: verify a user's NIP-05 identifier on the server, with an optional domain requirement

Verdict: **minor.**

- New columns `nip05` and `nip05VerifiedAt`. Upstream marks verification with a boolean named `<thing>Verified`: `emailVerified` on the user (`packages/core/src/db/get-tables.ts:217`), `phoneNumberVerified` in phone-number (`packages/better-auth/src/plugins/phone-number/schema.ts:13`). A timestamp says more and can stay, but the name should be decided before it ships, since renaming a column later is a migration. Recommendation: keep `nip05VerifiedAt`, and say in the guide why it is not a boolean.
- `NOSTR_IDENTIFIER_NOT_VERIFIED` follows core's `EMAIL_NOT_VERIFIED` (`packages/core/src/error/codes.ts:35`), and it cannot be `NOSTR_NIP05_…`: `defineErrorCodes` rejects digits in keys (`packages/core/src/utils/error-codes.ts:28-45`). Compliant as is.
- The private-address check is written by hand (`src/nip05.ts`, `BLOCKED_SUBNETS`). Core ships a host classifier with `isPublicRoutableHost` (`packages/core/src/utils/host.ts:426`, `classifyHost` at `320`). Fix: use it for the literal-host check where the oldest supported `@better-auth/core` exports it, and keep the DNS lookup, which core does not do.
- `verifyNip05.timeoutMs` is in milliseconds like the package's other timeouts (O4); consistent.
- A wrong configuration throws `BetterAuthError` from `init`, as passkey does at construction (`packages/passkey/src/index.ts:45-60`). Compliant.
- Overlaps #81 in `src/routes.ts` (see there).

### #87 chore(release): 0.8.1

Verdict: **compliant.**

release-please's version bump and changelog only. It will be regenerated as 0.9.0 once a `feat` from the list above merges, so there is nothing to fix in it.

## Fix list

Grouped for follow-up work. Items marked with a pull request number are done when that pull request merges.

**Errors and messages**

1. E3: coded `APIError` for an invalid `getNonce` result.
2. E4: 500 for `NOSTR_UNKNOWN_ERROR` on the client.
3. E5: reword `NOSTR_NO_SIGNER` and `NOSTR_RELAYS_NOT_CONFIGURED` (after #84).
4. E2: reference note now, `FAILED_TO_UNLINK_LAST_ACCOUNT` at 1.0.
5. E1: a sentence in the reference on why the codes are prefixed.

**Options, schema and naming**

1. O6: return `options` from the server plugin (in #79).
2. O8: `$Infer.NostrPubkey`, `Nostr` deprecated.
3. O4: `nonceExpiresIn` in seconds at 1.0, `nonceTtlMs` deprecated.
4. O1, O2, O3, O5, O7: #79.

**Hooks, endpoints, client and docs**

1. H2: `sensitiveSessionMiddleware` and `freshSessionMiddleware` on `addPubkey`.
2. H4: `fetchOptions` spread first, headers merged, `ClientFetchOption`.
3. H3: `parseUserOutput` and `parseSessionOutput` in the sign-in response.
4. H9: last-login-method recipe in the guide.
5. H8: `.meta` descriptions, `trim()` on `name`, response schemas.
6. H7: `operationId` equal to the endpoint key.
7. H6: `requireResourceOwnership` if the 1.7.0 floor exports it.
8. H1: #78. H5: #82.

**Per pull request**

- #77: after #79, rename `disableImplicitSignUp` to `disableSignUp`; drop the H2 known-risk entry once H2 is fixed.
- #78: none required; H3 and H9 fit here.
- #79: add `options` (O6); drop `modelName` from the base schema; correct the `mergeSchema` comment.
- #81: `allowSignUp(candidate, ctx)` instead of `request` in the candidate; rename or document `NOSTR_SIGN_UP_DISABLED`; share the profile helper with #85.
- #82: declare `nanostores` as a peer dependency; type the list item; rebase onto #78's path.
- #85: decide the `nip05VerifiedAt` name before release; use core's `isPublicRoutableHost` for the literal check; share the profile helper with #81.
- #80, #83, #84, #87: none.
