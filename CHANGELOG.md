# Changelog

## [0.9.0](https://github.com/leon-wbr/better-auth-nostr/compare/v0.8.0...v0.9.0) (2026-12-24)


### Features

* **client:** add a listPubkeys query atom refreshed by atomListeners ([#82](https://github.com/leon-wbr/better-auth-nostr/issues/82)) ([cf1a135](https://github.com/leon-wbr/better-auth-nostr/commit/cf1a1352ff1274523c259d64ae5b48c3ff93ddab))
* **client:** wait for a NIP-07 extension that injects late ([#84](https://github.com/leon-wbr/better-auth-nostr/issues/84)) ([54e8f8d](https://github.com/leon-wbr/better-auth-nostr/commit/54e8f8d6735e8b7e42c1fe5cb0f50889090873c4))
* sign in at POST /sign-in/nostr, keep /nostr/login as a deprecated alias ([#78](https://github.com/leon-wbr/better-auth-nostr/issues/78)) ([ffe0ef5](https://github.com/leon-wbr/better-auth-nostr/commit/ffe0ef5fb5be64045cd5c07e372e3c52274c2c67))
* **signer:** add RemoteNostrSigner.logout() to revoke the NIP-46 session ([#83](https://github.com/leon-wbr/better-auth-nostr/issues/83)) ([849add1](https://github.com/leon-wbr/better-auth-nostr/commit/849add174061c17cc90024fb5e4a665b3b84f60f))


### Bug Fixes

* **client:** signer time limits, custom clients and a stale key list ([#98](https://github.com/leon-wbr/better-auth-nostr/issues/98)) ([671b2da](https://github.com/leon-wbr/better-auth-nostr/commit/671b2daa332975ce01a8219b0858f8ef7c38a8ab))
* compatibility with the admin plugin and the latest Better Auth, with interop recipes and examples ([#86](https://github.com/leon-wbr/better-auth-nostr/issues/86)) ([bd7d3cc](https://github.com/leon-wbr/better-auth-nostr/commit/bd7d3ccb7126b29bd7e8a21f2e0e126f2a3e549a))
* **deps:** require nostr-tools 2.25 and check the NIP-98 window ourselves ([#93](https://github.com/leon-wbr/better-auth-nostr/issues/93)) ([92fa963](https://github.com/leon-wbr/better-auth-nostr/commit/92fa963ca27e7f2c9b72a57215ba323b4c0ad300))
* remote signers wait for a slow approval, and switch_relays no longer drops a pending signature ([#100](https://github.com/leon-wbr/better-auth-nostr/issues/100)) ([5862f23](https://github.com/leon-wbr/better-auth-nostr/commit/5862f23082b39fdb30958a9dc10976f6d128a5a1))
* the PR title check runs on pull_request, since GitHub blocks pull_request_target on public repos by default ([#88](https://github.com/leon-wbr/better-auth-nostr/issues/88)) ([093b528](https://github.com/leon-wbr/better-auth-nostr/commit/093b5280d34b1fbd7bcc4bfbaa45ea24565f5dd1))

## [0.8.0](https://github.com/leon-wbr/better-auth-nostr/compare/v0.7.0...v0.8.0) (2026-11-19)


### ⚠ BREAKING CHANGES

* require Node 22 and prove sign-in on Bun, Deno and Workers in CI ([#67](https://github.com/leon-wbr/better-auth-nostr/issues/67))
* rate-limit the nostr endpoints and require baseURL in production ([#63](https://github.com/leon-wbr/better-auth-nostr/issues/63))

### Features

* list, rename and remove linked pubkeys, mirrored as nostr accounts ([#68](https://github.com/leon-wbr/better-auth-nostr/issues/68)) ([4e0c9c7](https://github.com/leon-wbr/better-auth-nostr/commit/4e0c9c7d4cc5d3602a9a5ea79bb0ca3dbb71a2b7)), closes [#32](https://github.com/leon-wbr/better-auth-nostr/issues/32)
* rate-limit the nostr endpoints and require baseURL in production ([#63](https://github.com/leon-wbr/better-auth-nostr/issues/63)) ([781077f](https://github.com/leon-wbr/better-auth-nostr/commit/781077fea004be5c282e460a99aab88bbb0ceb9f))
* require Node 22 and prove sign-in on Bun, Deno and Workers in CI ([#67](https://github.com/leon-wbr/better-auth-nostr/issues/67)) ([b7dc483](https://github.com/leon-wbr/better-auth-nostr/commit/b7dc483b5525f123a3b9e628bfc363ebb21d5b58)), closes [#31](https://github.com/leon-wbr/better-auth-nostr/issues/31)


### Bug Fixes

* answer 409 or 200, not 500, when the same pubkey is added twice at once ([#71](https://github.com/leon-wbr/better-auth-nostr/issues/71)) ([c3e231f](https://github.com/leon-wbr/better-auth-nostr/commit/c3e231f9bcf947a9d7bfbb69e50826ee69089f52))

## [0.7.0](https://github.com/leon-wbr/better-auth-nostr/compare/v0.6.0...v0.7.0) (2026-11-16)


### ⚠ BREAKING CHANGES

* a stable code for every Nostr error, in $ERROR_CODES ([#52](https://github.com/leon-wbr/better-auth-nostr/issues/52))

### Features

* a stable code for every Nostr error, in $ERROR_CODES ([#52](https://github.com/leon-wbr/better-auth-nostr/issues/52)) ([6fbefa9](https://github.com/leon-wbr/better-auth-nostr/commit/6fbefa9597ad5a7224e44f8e9987e787e6051efe))


### Bug Fixes

* answer 500 for storage exceptions; a denied session stays 401 ([#50](https://github.com/leon-wbr/better-auth-nostr/issues/50)) ([d2f9442](https://github.com/leon-wbr/better-auth-nostr/commit/d2f94421a4f0c88e1e76920a596b370e97df93bc))
* **client:** re-verify the signer's event on sign-in too ([#53](https://github.com/leon-wbr/better-auth-nostr/issues/53)) ([f4a3fa0](https://github.com/leon-wbr/better-auth-nostr/commit/f4a3fa0882ff6e85067361126a046069bad22f2f))
* **example:** top-align the page, two columns from 1024px, readable light mode ([#62](https://github.com/leon-wbr/better-auth-nostr/issues/62)) ([2e51aa3](https://github.com/leon-wbr/better-auth-nostr/commit/2e51aa3ddd77d67a78aa01e069459a015f8e068b))
* make implicit sign-up atomic ([#46](https://github.com/leon-wbr/better-auth-nostr/issues/46)) ([5409a96](https://github.com/leon-wbr/better-auth-nostr/commit/5409a960a3225c0e2ba27305a2cc20cf1747f072))
