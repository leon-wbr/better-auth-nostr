/** Endpoint paths relative to Better Auth's base path. */
export const NOSTR_PATHS = {
  nonce: "/nostr/nonce",
  login: "/sign-in/nostr",
  /** @deprecated TODO(1.0): remove (#34). Use `login`. */
  legacyLogin: "/nostr/login",
  addPubkey: "/nostr/add-pubkey",
  listPubkeys: "/nostr/list-pubkeys",
  updatePubkey: "/nostr/update-pubkey",
  removePubkey: "/nostr/remove-pubkey",
} as const;

export type NostrPath = (typeof NOSTR_PATHS)[keyof typeof NOSTR_PATHS];

/** Better Auth's default `basePath`, used when the client sets none. */
export const DEFAULT_BASE_PATH = "/api/auth";

/**
 * The absolute URL of an endpoint, which is what a NIP-98 `u` tag carries. A
 * signature only verifies when the client's tag equals the server's URL byte
 * for byte, so both sides build it here. `baseURL` includes the base path,
 * like the server's `ctx.context.baseURL`.
 */
export const endpointURL = (baseURL: string, path: string) => {
  const trimmed = baseURL.endsWith("/") ? baseURL.slice(0, -1) : baseURL;
  return `${trimmed}${path.startsWith("/") ? path : `/${path}`}`;
};

/**
 * How far a NIP-98 event's `created_at` may be from the server's clock, either
 * way. The server checks it itself rather than trust the installed
 * nostr-tools; the client checks it too, to report a doomed token before it
 * is sent. Not a value NIP-98 defines.
 */
export const NIP98_MAX_CLOCK_DRIFT_SECONDS = 60;
