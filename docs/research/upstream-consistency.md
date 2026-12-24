---
title: Consistency with Better Auth and its plugins
description: Where better-auth-nostr follows the conventions of Better Auth core and its official plugins, where it differs, and what each open pull request changes about that.
---

An audit of `main` at `5862f23` (0.8.0 plus the unreleased 0.9.0 changes) and of the pull requests open on 24 December 2026, against Better Auth `v1.7.32`, the latest stable release that day. It was first written on 9 December against `97a1dcb` and `v1.7.30`; every upstream citation was checked again at `v1.7.32`, and none of the conventions changed in between. The plugins compared are passkey and SIWE, the two closest analogues, plus anonymous, magic-link, username, two-factor, phone-number, email-otp, generic-oauth, organization, admin and last-login-method.

"Ours" paths are relative to this repository; "upstream" paths are relative to the Better Auth repository at that tag. Severity is `major` for a difference a Better Auth user would trip over or that weakens a guarantee upstream gives, `minor` for a naming or shape difference with a cheap fix, and `info` for a deliberate difference that should stay.

## Summary

- 26 findings: 6 major, 14 minor and 6 deliberate differences marked `info`.
- Two are fixed on `main`: the sign-in path (H1) by #78 and the key-list atom (H5) by #82.
- Five major ones are still open on `main`. The sign-up options (O1), the schema option (O2) and the placeholder email (O3) are fixed on `feat/34-options-schema`, the branch of #79, which was closed without merging on 21 December. Linking a key with a plain session (H2) and `fetchOptions` replacing the NIP-98 header (H4) are fixed by #96.
- #80, #81, #85, #94, #95 and #96 are all stacked on #79's branch, so none of their fixes reaches `main` until that branch does in some form.
- None of the open pull requests adds a difference from upstream that isn't listed here as deliberate.

## Findings on main

### Errors and messages

| ID | Area | Ours | Upstream | Severity | Fix |
| --- | --- | --- | --- | --- | --- |
| E1 | Error code keys | Every key carries the plugin prefix, `NOSTR_INVALID_NONCE` and so on (`src/error-codes.ts:10-33`). | Keys have no prefix inside `<PLUGIN>_ERROR_CODES`: `PASSKEY_NOT_FOUND`, `USER_NOT_FOUND` (`packages/passkey/src/error-codes.ts:3-23`), `INVALID_CODE` (`packages/better-auth/src/plugins/two-factor/error-code.ts:3-19`). | info | Keep. The codes are public API, and upstream's unprefixed keys collide once merged into `authClient.$ERROR_CODES` (passkey's `USER_NOT_FOUND` at `error-codes.ts:13` shadows core's). #94 says so in `docs/reference.md`. |
| E2 | Removing the last credential | Own code `NOSTR_CANNOT_REMOVE_LAST_PUBKEY`, 400 (`src/routes.ts:720-728`, `src/error-codes.ts:21-22`). | Core answers the same rule, `allowUnlinkingAll` included, with `FAILED_TO_UNLINK_LAST_ACCOUNT` (`packages/better-auth/src/api/routes/account.ts:524-528`, `packages/core/src/error/codes.ts:45`). | minor | At 1.0, throw `BASE_ERROR_CODES.FAILED_TO_UNLINK_LAST_ACCOUNT`, so an app handles one code for `unlinkAccount` and `removePubkey`. Until then keep the code and name the core one beside it in the reference, as #94 does. |
| E3 | Invalid `getNonce` result | `throw new BetterAuthError(...)` inside the endpoint, so the response is an uncoded 500 (`src/routes.ts:410-414`). | SIWE answers `APIError` 500 with a code, `SIWE_INVALID_NONCE` (`packages/better-auth/src/plugins/siwe/index.ts:75-82`). | minor | Throw `APIError.from("INTERNAL_SERVER_ERROR", …)` with a new code, for example `NOSTR_INVALID_NONCE_GENERATOR`, and log the detail. #94 does this. |
| E4 | Unknown client-side error | `NOSTR_UNKNOWN_ERROR` is reported as 400 `BAD_REQUEST` (`src/client.ts:60-74`). | The passkey client reports any failed sign-in ceremony as 400, with the WebAuthn error's code or `AUTH_CANCELLED` (`packages/passkey/src/client.ts:82-92`); registering a passkey keeps 400 for WebAuthn errors and has 500 `UNKNOWN_ERROR` for the rest (`packages/passkey/src/client.ts:276-297`). | info | Keep 400. `NOSTR_UNKNOWN_ERROR` is mostly a signer that refuses, because NIP-07 and NIP-46 have no standard error for it, and passkey answers a cancelled ceremony with 400. The first version of this audit proposed 500. |
| E5 | Message wording | Two messages read like code or a to-do list: `NOSTR_NO_SIGNER` (`src/error-codes.ts:23-24`) and `NOSTR_RELAYS_NOT_CONFIGURED`, "getProfile needs nostrClient({ relays })" (`src/error-codes.ts:31`). | Messages are sentences, also for configuration mistakes: `ORIGIN_NOT_CONFIGURED` (`packages/passkey/src/error-codes.ts:4-5`). | minor | Reword as sentences, for example "No signer is available. Pass `signer` or `nsec`, or install a NIP-07 extension." The reference says messages are not API, so this is not breaking. #94 does this. |

### Options, schema and naming

| ID | Area | Ours | Upstream | Severity | Fix |
| --- | --- | --- | --- | --- | --- |
| O1 | Turning sign-up off | `disableSignUp` exists but does nothing, and `disableImplicitSignUp` rejects every unknown key (`src/types.ts:40-52`, `src/routes.ts:455-460`). | `disableSignUp` is the option that rejects new users (`packages/better-auth/src/plugins/magic-link/index.ts:60-65`, used at `434-462`). `disableImplicitSignUp` means something else: sign-up only when the call passes `requestSignUp` (`packages/better-auth/src/plugins/generic-oauth/types.ts:234-242`). | major | #79's branch: `disableSignUp` works, `disableImplicitSignUp` becomes a deprecated alias. |
| O2 | Renaming the model and columns | Top-level `modelName` and `fields` options, mapped by hand to `fieldName` (`src/types.ts:53-58`, `src/types.ts:79-86`, `src/index.ts:79-114`). | One `schema` option typed `InferOptionSchema<typeof schema>`, applied with `mergeSchema` (`packages/passkey/src/types.ts:152-155`, `packages/passkey/src/index.ts:103`, `packages/better-auth/src/plugins/siwe/index.ts:42` and `104`, `packages/better-auth/src/db/schema.ts:279-321`). | major | #79's branch: `schema: { nostrPubkey: { modelName, fields } }` through `mergeSchema`, the old options deprecated. |
| O3 | Email of a user without one | `npub1…@nostr.local` (`src/routes.ts:328-330`). `.local` is the mDNS zone. | `createPlaceholderEmail({ identifier, namespace })`, giving `<identifier>@<namespace>.placeholder.invalid` (`packages/core/src/utils/email.ts:6` and `24-36`), used by SIWE (`packages/better-auth/src/plugins/siwe/index.ts:307-312`) and anonymous (`packages/better-auth/src/plugins/anonymous/index.ts:111`). | major | #79's branch switches the default. Existing users keep the address they have; the upgrade guide should say that both forms exist after the upgrade. |
| O4 | Durations | Milliseconds, with an `Ms` suffix: `nonceTtlMs` (`src/types.ts:59-64`) and `relayTimeoutMs` (`src/types.ts:16-21`). | Seconds, named `expiresIn` (`packages/better-auth/src/plugins/magic-link/index.ts:30-34`, `packages/better-auth/src/plugins/phone-number/types.ts:64`, `packages/better-auth/src/plugins/email-otp/types.ts:40`). | minor | #95 adds `nonceExpiresIn` in seconds and deprecates `nonceTtlMs`, which goes in 1.0. Keep `relayTimeoutMs` and the signer timeouts in milliseconds: they are network timeouts, with no upstream option to match. |
| O5 | `version` on the plugin objects | Neither plugin object has one (`src/index.ts:33-34`, `src/client.ts:350-351`). | `version: PACKAGE_VERSION` on server and client (`packages/passkey/src/index.ts:74-75`, `packages/passkey/src/client.ts:326-327`, `packages/better-auth/src/plugins/siwe/index.ts:102-103`). | minor | #79's branch adds both. |
| O6 | `options` on the server plugin | Not returned (`src/index.ts:33-127`). | Every plugin returns the options it was created with, so other plugins and `ctx.context.getPlugin` can read them (`packages/passkey/src/index.ts:105`, `packages/better-auth/src/plugins/siwe/index.ts:476`, `packages/better-auth/src/plugins/magic-link/index.ts:514`; the field is `packages/core/src/types/plugin.ts:142`). | minor | #79's branch returns `options`. |
| O7 | Plugin registry type | No `BetterAuthPluginRegistry` augmentation (`src/index.ts:130-131`). | `declare module "@better-auth/core"` with `{ creator: typeof plugin }` (`packages/passkey/src/index.ts:22-28`, `packages/better-auth/src/plugins/siwe/index.ts:27-33`). | minor | #79's branch adds it. |
| O8 | `$Infer` key | `$Infer: { Nostr: NostrPubkey }` (`src/client.ts:324`), named after the deprecated alias type (`src/types.ts:144-145`). | The key is the model's type name: `$Infer: { Passkey: Passkey }` (`packages/passkey/src/client.ts:317-319`). | minor | #95 adds `NostrPubkey` to `$Infer` and keeps `Nostr` as a deprecated key until 1.0. |
| O9 | Rate limit option | One entry per endpoint: `rateLimit: { nonce, login, addPubkey }` (`src/types.ts:97-106`, `src/index.ts:22-26` and `116-123`). | One `{ window, max }` for the plugin (`packages/better-auth/src/plugins/magic-link/index.ts:66-79` and `502-513`). | info | Keep: three endpoints with different costs need three limits. The defaults already follow upstream: sign-in 3 per 10 s is core's sign-in rule (`packages/better-auth/src/api/rate-limiter/index.ts:444-457`) and two-factor's (`packages/better-auth/src/plugins/two-factor/index.ts:673-679`). |
| O10 | Email generator name | `generateEmail(npub, pubkey)` (`src/types.ts:72-78`). | `generateRandomEmail()` and `emailDomainName` (`packages/better-auth/src/plugins/anonymous/types.ts:19-23` and `62-67`), `emailDomainName` alone in SIWE (`packages/better-auth/src/plugins/siwe/index.ts:37`). | info | Keep the name: the address is derived from the key, not random. Adding `emailDomainName` would let an app choose the domain the way SIWE users expect; optional. |
| O11 | Optional options and `undefined` | Optional properties are plain `name?: T` (`src/types.ts:45`, `52`, `58`, `64`, `71`), so an app with `exactOptionalPropertyTypes` can't pass `undefined` through. | Optional options are written `name?: T \| undefined` (`packages/passkey/src/types.ts:155`, `packages/better-auth/src/plugins/siwe/index.ts:37-42`, `packages/better-auth/src/plugins/magic-link/index.ts:34`). | minor | Type new options that way (#81, #85 and #95 do); change the existing ones together when `src/types.ts` is next touched on `main`. |

### Hooks, endpoints, client and docs

| ID | Area | Ours | Upstream | Severity | Fix |
| --- | --- | --- | --- | --- | --- |
| H1 | Sign-in path and endpoint key | Fixed: `POST /sign-in/nostr`, key `signInNostr` (`src/endpoints.ts:4`, `src/index.ts:71`), with `/nostr/login` as a deprecated alias (`src/index.ts:72`). It was `/nostr/login` only. | `POST /sign-in/<method>`, key `signIn<Method>`: `/sign-in/anonymous` (`packages/better-auth/src/plugins/anonymous/index.ts:123`), `signInMagicLink` at `/sign-in/magic-link` (`packages/better-auth/src/plugins/magic-link/index.ts:228-229`), `/sign-in/username` (`packages/better-auth/src/plugins/username/index.ts:391`), `/sign-in/phone-number` (`packages/better-auth/src/plugins/phone-number/routes.ts:66`), `/sign-in/email-otp` (`packages/better-auth/src/plugins/email-otp/routes.ts:604`). Core and other plugins key behaviour off the prefix: the sign-in rate rule (`packages/better-auth/src/api/rate-limiter/index.ts:444-457`) and the anonymous plugin's account-linking hook (`packages/better-auth/src/plugins/anonymous/index.ts:338-349`). | major | Done in #78. |
| H2 | Session needed to link a key | `/nostr/add-pubkey` uses `sessionMiddleware` alone (`src/routes.ts:536`), so a session read from the cookie cache is enough and its age does not matter. | Adding a credential needs an authoritative and fresh session: passkey registration uses `[sensitiveSessionMiddleware, freshSessionMiddleware]` (`packages/passkey/src/routes.ts:221-222` and `645-646`), `/link-social` uses `sensitiveSessionMiddleware` (`packages/better-auth/src/api/routes/account.ts:220`); the middlewares are at `packages/better-auth/src/api/routes/session.ts:567` and `604`. | major | `use: [sensitiveSessionMiddleware, freshSessionMiddleware]` on `addPubkey`. A stale session then answers 403 `SESSION_NOT_FRESH`, so this is a behaviour change for 0.x minor notes. Both middlewares exist in 1.7.0, the oldest supported Better Auth. #96 does this; the threat model (`docs/threat-model.md:122`) lists it as a known risk until then. |
| H3 | Sign-in response | `{ session, user }` with the rows as stored (`src/routes.ts:497`). | The user goes through `parseUserOutput`, which drops fields marked `returned: false`, and the response carries `token` (`packages/better-auth/src/api/routes/sign-in.ts:643-651`, `packages/better-auth/src/plugins/anonymous/index.ts:202`, `packages/better-auth/src/plugins/magic-link/index.ts:489-493`). Passkey still returns the raw rows at this tag (`packages/passkey/src/routes.ts:1076-1084`). | minor | Return `parseUserOutput(ctx.context.options, user)` and `parseSessionOutput(ctx.context.options, session)`, both exported from `better-auth/db` (`packages/better-auth/src/db/schema.ts:60` and `118`). Adding a top-level `token` is optional and additive. #96 does the filtering. |
| H4 | `fetchOptions` on the client actions | `throw` isn't set, so a caller's `throw: true` replaces the `{ data, error }` result the reference promises. `fetchOptions` is spread last, after `headers` and `body`, so a caller's `fetchOptions.headers` replaces the NIP-98 `Authorization` header and `fetchOptions.body` the nonce (`src/client.ts:244-249` and `265-269`). Typed `BetterFetchOption` (`src/client.ts:10`, `236`). | Registering a passkey spreads the caller's options first and sets `body`, `method` and `throw: false` after them (`packages/passkey/src/client.ts:217-231`); signing in protects `method` and `throw`, since `body` comes before the spread (`packages/passkey/src/client.ts:98-106`). Neither sends a header of its own, so passkey has nothing like our `Authorization` to lose. Typed `ClientFetchOption` from `@better-auth/core` (`packages/passkey/src/client.ts:1-5` and `54`). | major | Spread `fetchOptions` first, then merge headers so `authorization` always wins, then `method`, `body` and `throw: false`. Type the parameter `ClientFetchOption`. Add a test that passes `fetchOptions.headers`. #96 does all of this. |
| H5 | Query atom for the key list | Fixed: a `listPubkeys` atom and `atomListeners` (`src/client.ts:148-163` and `363-374`). There was neither, so a key list went stale after add, rename or remove. | `listPasskeys` atom through `useAuthQuery`, refreshed by `atomListeners` on the mutating paths and `/sign-out` (`packages/passkey/src/client.ts:334-368`). | minor | Done in #82. |
| H6 | Ownership check | A helper, `findOwnPubkey`, in each handler (`src/routes.ts:605-620`). | The `requireResourceOwnership` middleware (`packages/passkey/src/routes.ts:1183-1191` and `1259-1270`, defined at `packages/better-auth/src/api/middlewares/authorization.ts:16`, exported from `packages/better-auth/src/api/middlewares/index.ts:1`). | info | Keep the helper. The middleware exists in 1.7.0, but it answers 403 or 401 for another user's row (`packages/better-auth/src/api/middlewares/authorization.ts:37-41`), which tells the caller that the id exists. Ours answers 404 for a missing key and for someone else's alike. |
| H7 | Endpoint keys and operation ids | Keys without the plugin's name, `addPubkey`, `listPubkeys`, `updatePubkey`, `removePubkey` (`src/index.ts:73-76`), while their OpenAPI ids have it, `addNostrPubkey`, `listNostrPubkeys` (`src/routes.ts:543`, `630`, `668`, `697`). | The key names the plugin's noun and is what `auth.api` exposes: `listPasskeys`, `deletePasskey`, `updatePasskey` (`packages/passkey/src/index.ts:99-101`), `getSiweNonce` (`packages/better-auth/src/plugins/siwe/index.ts:106`). | minor | Leave the keys (renaming `auth.api.addPubkey` is breaking for little gain) and make each `operationId` equal its key, or decide the rename for 1.0 in one go with E2 and O4. #96 sets the ids. |
| H8 | Body schemas | Validation messages as strings (`src/routes.ts:381-383`, `429`, `538`) and no `trim()` on `name` (`src/routes.ts:539`, `664`); most responses have no OpenAPI schema (`src/routes.ts:426-442`). | Fields described with `.meta({ description })`, names trimmed (`packages/passkey/src/routes.ts:1157-1161` and `1230-1237`); response schemas given (`packages/passkey/src/routes.ts:1116-1143`). | minor | #96: `.meta({ description })`, `.trim()` on `name`, and a schema for every 200 response. |
| H9 | Other plugins that look at the sign-in path | `docs/guide.md:230-232` covers two-factor only. | last-login-method resolves the method from the path and knows no Nostr path (`packages/better-auth/src/plugins/last-login-method/index.ts:81-98`; `v1.7.32` added username and phone-number); it needs `customResolveMethod` (`packages/better-auth/src/plugins/last-login-method/index.ts:103-107`). | minor | #96 adds a paragraph and the `customResolveMethod` recipe to the guide's "Other Better Auth plugins" section. |
| H10 | Tests layout | A top-level `tests/` directory with its own `createTestAuth` over `betterAuth` and `memoryAdapter` (`tests/helpers.ts:3-4` and `18-30`). | Tests sit beside the source and build the instance with `getTestInstance`, exported as `better-auth/test` (`packages/passkey/src/passkey.test.ts:5` and `62`, `packages/better-auth/src/plugins/siwe/siwe.test.ts:2` and `46`). | info | Keep the layout; it is a single-package repository. `getTestInstance` would remove part of `tests/helpers.ts` and is worth a try when the helpers are next touched. |

## What already matches

These were checked and need no change.

- Plugin `id` `"nostr"` on server and client, like `"siwe"` and `"passkey"` (`src/index.ts:34`, `src/client.ts:351`; `packages/better-auth/src/plugins/siwe/index.ts:102`).
- `$ERROR_CODES` on both plugins, built with `defineErrorCodes` (`src/index.ts:126`, `src/client.ts:386`; `packages/passkey/src/index.ts:104`, `packages/passkey/src/client.ts:369`).
- Database hooks installed from `init` (`src/index.ts:36-67`), as the admin plugin does (`packages/better-auth/src/plugins/admin/admin.ts:77`).
- An `account` row per key with `providerId` and `accountId`, and `createUser(…, { method })` (`src/routes.ts:151-156`, `340-343`; `packages/better-auth/src/plugins/siwe/index.ts:354-383`).
- Nonces in the `verification` table under a `nostr:` prefix, consumed atomically, capped to the 255-character identifier (`src/routes.ts:47-49`, `67-70`; `packages/better-auth/src/plugins/siwe/index.ts:50-56`, `157-160`), and `/nostr/nonce` beside `/siwe/nonce` (`packages/better-auth/src/plugins/siwe/index.ts:106`).
- `getNonce`, `mapProfileToUser` and `overrideUserInfoOnSignIn` carry upstream's names (`packages/better-auth/src/plugins/siwe/index.ts:39`, `packages/better-auth/src/plugins/generic-oauth/types.ts:192-196`, `packages/better-auth/src/plugins/one-tap/index.ts:224`).
- A refused session is 401 `FAILED_TO_CREATE_SESSION`, as in core's email sign-in (`src/routes.ts:488-493`; `packages/better-auth/src/api/routes/sign-in.ts:622-627`).
- `removePubkey` needs a fresh session and honours `allowUnlinkingAll`, as `/unlink-account` does (`src/routes.ts:693`, `720-722`; `packages/better-auth/src/api/routes/account.ts:493`, `524`).
- Schema field names and types line up with passkey's: `name`, `publicKey`, `userId` with a reference to `user.id` and an index, `createdAt` (`src/index.ts:82-106`; `packages/passkey/src/schema.ts:6-22`, `44-47`).
- Client plugin shape: `$InferServerPlugin`, `getActions`, `pathMethods`, actions under `signIn.nostr` and `nostr.*`, the `{ data, error }` result with 400 `BAD_REQUEST` for a failed signing, and `$sessionSignal` after sign-in (`src/client.ts:251`, `321-325`, `353-385`; `packages/passkey/src/client.ts:82-92`, `108`, `301-320`).
- Docs layout of the landing page: Installation, Usage, Schema, Options (`docs/index.mdx:14`, `98`, `151`, `169`; `docs/content/docs/plugins/passkey.mdx:11`, `132`, `381`, `455`).

## Open pull requests

#90 and #91 are based on `main` and only add docs. #80, #81, #85, #94, #95 and #96 are based on `feat/34-options-schema`, the branch of #79, which is closed; they are siblings, not a chain. #87 is release-please's.

The base left `main` at #93 and holds #78 as its four original commits, so whichever way it reaches `main`, each of these needs a rebase that drops those four and picks up #77, #82, #83, #84 and #97 to #100.

| Pull request | Verdict | Findings | Needs #79's branch for |
| --- | --- | --- | --- |
| #80 | compliant | none | nothing; the change is in the signer alone |
| #81 | compliant | none open | `disableSignUp` (O1), which it is checked after |
| #85 | compliant | none open | `schema.nostrPubkey.fields` (O2), which renames its two columns |
| #94 | compliant | fixes E3, E5; documents E1, E2 | nothing |
| #95 | compliant | fixes O4, O8 | the deprecation-warning table in `src/index.ts` |
| #96 | compliant | fixes H2, H3, H4, H7, H8, H9 | nothing |

### #80 feat!: require relays in createNostrConnectSession

Client-side signer API with no upstream counterpart. The `console.warn` for a deprecated call follows magic-link's (`packages/better-auth/src/plugins/magic-link/index.ts:38-43` and `189-191`).

### #81 feat: allowSignUp callback to decide which new pubkeys get an account

- Upstream has no `allowSignUp`. Its callbacks receive the endpoint context: passkey's `resolveUser({ ctx, context })` and `afterVerification({ ctx, … })` (`packages/passkey/src/types.ts:61-66`, `77-85`), magic-link's `sendMagicLink(data, ctx)` (`packages/better-auth/src/plugins/magic-link/index.ts:51-59`), anonymous's `generateName(ctx)` (`packages/better-auth/src/plugins/anonymous/types.ts:50-60`). `allowSignUp(candidate, ctx)` has magic-link's shape.
- `NOSTR_SIGN_UP_NOT_ALLOWED` (403) is distinct from `disableSignUp`'s `NOSTR_PUBKEY_NOT_REGISTERED` (401), and the reference lists both.
- It shares the `lookupProfile` helper with #85, so the second to merge rebases onto the first's.

### #85 feat: verify a user's NIP-05 identifier on the server, with an optional domain requirement

- `nip05VerifiedAt` is a timestamp where upstream has booleans, `emailVerified` (`packages/core/src/db/get-tables.ts:217`) and `phoneNumberVerified` (`packages/better-auth/src/plugins/phone-number/schema.ts:13`). This is deliberate, because a `nostr.json` entry can disappear at any time, and the guide says so.
- `NOSTR_IDENTIFIER_NOT_VERIFIED` follows core's `EMAIL_NOT_VERIFIED` (`packages/core/src/error/codes.ts:35`). It cannot be `NOSTR_NIP05_…`: `defineErrorCodes` rejects digits in keys (`packages/core/src/utils/error-codes.ts:28-45`).
- Hosts are judged by core's `isPublicRoutableHost` and `classifyHost` (`packages/core/src/utils/host.ts:426` and `320`), both in 1.7.0. The DNS lookup is ours; core has none.
- `verifyNip05.timeoutMs` is in milliseconds like the package's other network timeouts (O4).
- A wrong configuration throws `BetterAuthError`, as passkey does (`packages/passkey/src/index.ts:45-60`).

### #94 fix: coded 500 for an invalid getNonce result

SIWE's answer to the same mistake is a coded 500 (`packages/better-auth/src/plugins/siwe/index.ts:75-82`). SIWE puts the rule in the response; #94 keeps it in the server log, since a visitor can't act on it.

### #95 feat: nonceExpiresIn in seconds and $Infer.NostrPubkey

Name and unit follow `expiresIn` (`packages/better-auth/src/plugins/magic-link/index.ts:30-34`), and the `$Infer` key follows `Passkey` (`packages/passkey/src/client.ts:317-319`).

### #96 fix!: fresh session for add-pubkey, filtered sign-in output, fetchOptions that keep the NIP-98 header

The middlewares are the pair passkey registration uses (`packages/passkey/src/routes.ts:221-222`), and the response schemas refer to core's `Session` and `User` as passkey's do (`packages/passkey/src/routes.ts:923-926`). H6 is left out on purpose (see the table). Whichever of this and #85 merges second adds `nip05` and `nip05VerifiedAt` to the response schemas. After a rebase onto `main`, the known risk at `docs/threat-model.md:122` should go.

## What is left

Nothing above needs a new pull request before 1.0, once #79's branch and the six on top of it have a way to `main`.

- **With #79's branch:** O1, O2, O3, O5, O6, O7. The threat model and its `disableImplicitSignUp` mentions (`docs/threat-model.md:39`, `71`, `78`) then change to `disableSignUp`, and with #95 its `nonceTtlMs` (`docs/threat-model.md:36`, `125`) to `nonceExpiresIn`.
- **With the open pull requests:** E3, E5 and the notes on E1 and E2 (#94), O4, O8 (#95), H2, H3, H4, H7, H8, H9 (#96).
- **At 1.0:** E2, the switch to `FAILED_TO_UNLINK_LAST_ACCOUNT`, together with removing the deprecated names.
- **When next touched:** O11 for the existing options.
- **Keep as they are:** E1's prefix, E4, O9, O10, H6, H10.
