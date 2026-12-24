import {
  getPublicKey as derivePublicKey,
  type EventTemplate,
  generateSecretKey,
  type Event as NostrEvent,
  nip19,
} from "nostr-tools";
import type { AbstractSimplePool } from "nostr-tools/abstract-pool";
import {
  type BunkerPointer,
  BunkerSigner,
  type ClientMetadata,
  createNostrConnectURI,
  parseBunkerInput,
  toBunkerURL,
} from "nostr-tools/nip46";
import { SimplePool } from "nostr-tools/pool";
import { PlainKeySigner, type Signer } from "nostr-tools/signer";
import { bytesToHex, hexToBytes } from "nostr-tools/utils";
import { NIP98_MAX_CLOCK_DRIFT_SECONDS } from "./endpoints";
import { NOSTR_ERROR_CODES, NostrClientError } from "./error-codes";

export { NIP98_MAX_CLOCK_DRIFT_SECONDS };

/**
 * Anything that can hand out a public key and sign an event: a local secret
 * key, a NIP-07 extension, or a NIP-46 remote signer. Every `Signer` from
 * `nostr-tools/signer` is one; this type is wider (it doesn't require a
 * `VerifiedEvent`) so that any caller-supplied signer fits.
 */
export interface NostrSigner {
  getPublicKey(): Promise<string>;
  signEvent(event: EventTemplate): Promise<NostrEvent>;
}

/** Fails to compile if upstream's `Signer` stops satisfying `NostrSigner`. */
const _signerCompat: NostrSigner = null as unknown as Signer;
void _signerCompat;

/**
 * A signer backed by a live NIP-46 connection to a remote signer. Calling its
 * `getPublicKey` or `signEvent` yourself waits until the signer answers or you
 * `close()` it; `timeoutMs` only bounds the client actions.
 */
export interface RemoteNostrSigner extends NostrSigner {
  /** Persist alongside `bunkerUri` to resume without a new approval prompt. */
  clientSecretKey: Uint8Array;
  /**
   * The connection as a `bunker://` URI, resolved after the handshake. Persist
   * it with `clientSecretKey` and hand both back to `createBunkerSigner` to
   * resume — this is the only way to resume a `nostrconnect://` session, whose
   * remote pubkey and relays are not known until the signer answers.
   */
  readonly bunkerUri: string;
  /**
   * Closes the relay subscription, and the pool if we opened it. The remote
   * signer keeps this client authorised; use `logout()` to end that too.
   */
  close(): Promise<void>;
  /**
   * Sends NIP-46 `logout`, so the remote signer revokes this client, then
   * closes like `close()`, also when the signer refuses or times out. Delete
   * the persisted `clientSecretKey` and `bunkerUri` afterwards: NIP-46 says a
   * logged-out client key must not be reused.
   *
   * @param timeoutMs - How long to wait for the signer to acknowledge.
   * @defaultValue 300000 (5 minutes)
   */
  logout(timeoutMs?: number): Promise<void>;
}

/** Reject a little before the server does, leaving room for network transit. */
const CLIENT_FRESHNESS_MARGIN_SECONDS = 5;

const DEFAULT_NOSTR_CONNECT_RELAYS = ["wss://relay.nsec.app"];

/** Enough to mint NIP-98 tokens; apps needing more can widen it. */
const DEFAULT_PERMS = ["sign_event:27235"];

/** How long to wait on a remote signer before giving up. */
export const DEFAULT_SIGNER_TIMEOUT_MS = 300_000;

/** NIP-07 extensions inject `window.nostr` at `document_end`, a moment after load. */
const DEFAULT_EXTENSION_WAIT_MS = 500;
const EXTENSION_POLL_MS = 50;

type WindowNostr = {
  getPublicKey: () => Promise<string> | string;
  signEvent: (event: EventTemplate) => Promise<NostrEvent> | NostrEvent;
};

/**
 * NIP-46 requests park a promise until the signer answers over a relay. We
 * turn off the limits of `nostr-tools` (`timeout: 0`, and `authTimeout: 0`
 * after an auth URL), which would undercut `timeoutMs` with an error that has
 * no code, so without this an offline bunker or an ignored approval prompt
 * hangs the caller forever.
 */
export const withTimeout = async <T>(
  work: Promise<T>,
  ms: number,
  message?: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new NostrClientError(
                NOSTR_ERROR_CODES.NOSTR_SIGNER_TIMEOUT,
                message,
              ),
            ),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

/** Decodes a bech32 nsec or hex secret key; throws on anything else. */
export const parseSecretKey = (input: string): Uint8Array => {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Missing NSEC private key");

  const lower = trimmed.toLowerCase();
  if (nip19.NostrTypeGuard.isNSec(lower)) {
    // The type guard only checks the shape, so a bad checksum still reaches
    // decode() and would surface as a raw bech32 error.
    try {
      const decoded = nip19.decode(lower);
      if (decoded.type !== "nsec") throw new Error();
      return decoded.data;
    } catch {
      throw new Error("Invalid NSEC private key");
    }
  }

  if (/^[a-f0-9]{64}$/i.test(trimmed)) {
    return hexToBytes(trimmed.toLowerCase());
  }

  throw new Error("Invalid NSEC private key");
};

/** Signs locally with a raw secret key held in the browser. */
export const createPrivateKeySigner = (nsec: string): NostrSigner =>
  new PlainKeySigner(parseSecretKey(nsec));

const getExtension = (): WindowNostr | null => {
  if (typeof window === "undefined") return null;
  const ext = (window as unknown as { nostr?: WindowNostr }).nostr;
  return ext && typeof ext.signEvent === "function" ? ext : null;
};

/** Signs through the NIP-07 extension at `window.nostr`; `null` without one. */
export const createExtensionSigner = (): NostrSigner | null => {
  const ext = getExtension();
  if (!ext) return null;
  return {
    getPublicKey: async () => await ext.getPublicKey(),
    signEvent: async (event) => await ext.signEvent(event),
  };
};

/**
 * Which signer `signIn.nostr`, `nostr.addPubkey` and `nostr.signEvent` use.
 * Without `signer` or `nsec`, the NIP-07 extension at `window.nostr` signs.
 */
export type SignerSource = {
  /** Any `NostrSigner`: a bunker session, a hardware signer, a test double. Wins over `nsec`. */
  signer?: NostrSigner;
  /** A bech32 nsec or 64-character hex secret key. Used when no `signer` is given. */
  nsec?: string;
  /**
   * How long to wait for the signer before failing with `NOSTR_SIGNER_TIMEOUT`.
   *
   * @defaultValue 300000 (5 minutes)
   */
  timeoutMs?: number;
  /**
   * How long to wait for a NIP-07 extension to appear at `window.nostr` before
   * failing with `NOSTR_NO_SIGNER`, for a click right after page load.
   *
   * @defaultValue 500
   */
  extensionWaitMs?: number;
};

const waitForExtension = async (waitMs: number) => {
  const deadline = Date.now() + waitMs;
  let extension = createExtensionSigner();
  while (!extension && typeof window !== "undefined" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, EXTENSION_POLL_MS));
    extension = createExtensionSigner();
  }
  return extension;
};

/**
 * Picks the signer for a request: an explicitly passed one wins, then a raw
 * secret key, then a NIP-07 extension.
 */
export const resolveSigner = async (
  source?: SignerSource,
): Promise<NostrSigner> => {
  if (source?.signer) return source.signer;
  if (source?.nsec) return createPrivateKeySigner(source.nsec);
  const extension = await waitForExtension(
    source?.extensionWaitMs ?? DEFAULT_EXTENSION_WAIT_MS,
  );
  if (extension) return extension;
  throw new NostrClientError(NOSTR_ERROR_CODES.NOSTR_NO_SIGNER);
};

type RemoteTransportOptions = {
  /**
   * The client-side key that talks to the remote signer. Pass the persisted
   * one, with `signer.bunkerUri`, to resume a session without a new approval prompt.
   *
   * @defaultValue a new key
   */
  clientSecretKey?: Uint8Array;
  /** Called with a URL the user must open to approve the connection. */
  onAuthUrl?: (url: string) => void;
  /**
   * NIP-46 permissions to request. The default only covers sign-in.
   *
   * @defaultValue ["sign_event:27235"]
   */
  perms?: string[];
  /** `name`, `url` and `image` the remote signer shows while approving. */
  metadata?: ClientMetadata;
  /**
   * A `nostr-tools` relay pool. One you pass stays open on `close()`; one
   * opened for you is closed.
   *
   * @defaultValue a new pool
   */
  pool?: AbstractSimplePool;
};

/** Options of `createBunkerSigner`. */
export interface BunkerSignerOptions extends RemoteTransportOptions {
  /**
   * How long to wait for the connection to be approved.
   *
   * @defaultValue 300000 (5 minutes)
   */
  timeoutMs?: number;
}

/** Returned rather than inlined: nostr-tools 2.25's types lack `timeout`. */
const bunkerParams = (
  options: RemoteTransportOptions,
  ownedPool?: SimplePool,
) => ({
  pool: options.pool ?? ownedPool,
  onauth: options.onAuthUrl,
  timeout: 0,
  authTimeout: 0,
});

const wrapBunker = (
  signer: BunkerSigner,
  clientSecretKey: Uint8Array,
  ownedPool?: SimplePool,
): RemoteNostrSigner => {
  const close = async () => {
    await signer.close();
    ownedPool?.destroy();
  };
  return {
    clientSecretKey,
    // A getter, because switchRelays() can rewrite `bp` after the handshake.
    get bunkerUri() {
      return toBunkerURL(signer.bp);
    },
    getPublicKey: () => signer.getPublicKey(),
    signEvent: (event) => signer.signEvent(event),
    close,
    logout: async (timeoutMs = DEFAULT_SIGNER_TIMEOUT_MS) => {
      try {
        await withTimeout(
          signer.logout(),
          timeoutMs,
          "The remote signer did not acknowledge the logout in time",
        );
      } finally {
        await close();
      }
    },
  };
};

/**
 * `BunkerSigner.connect()` hardcodes an empty string in NIP-46's permission
 * slot, so requested permissions never reach the signer and it re-prompts on
 * every signature. Sending the request ourselves is state-equivalent —
 * `connect()` touches nothing else.
 */
const connectWithPerms = (
  signer: BunkerSigner,
  pointer: BunkerPointer,
  options: RemoteTransportOptions,
) =>
  signer.sendRequest("connect", [
    pointer.pubkey,
    pointer.secret ?? "",
    (options.perms ?? DEFAULT_PERMS).join(","),
    JSON.stringify(options.metadata ?? {}),
  ]);

/**
 * Connects to a NIP-46 remote signer the user already has, addressed by a
 * `bunker://` URI or a NIP-05 identifier (nsec.app, Amber, nsecbunker, …).
 */
export const createBunkerSigner = async (
  input: string,
  options: BunkerSignerOptions = {},
): Promise<RemoteNostrSigner> => {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Missing bunker:// URI or NIP-05 identifier");
  }

  const pointer: BunkerPointer | null = await parseBunkerInput(trimmed);
  if (!pointer) {
    throw new Error(
      `Not a bunker:// URI or a NIP-05 identifier with a NIP-46 provider: ${trimmed}`,
    );
  }
  if (pointer.relays.length === 0) {
    throw new Error(
      "bunker:// URI has no relay parameter — the remote signer cannot be reached",
    );
  }

  const clientSecretKey = options.clientSecretKey ?? generateSecretKey();
  const ownedPool = options.pool ? undefined : new SimplePool();
  const signer = BunkerSigner.fromBunker(
    clientSecretKey,
    pointer,
    bunkerParams(options, ownedPool),
  );

  try {
    await withTimeout(
      connectWithPerms(signer, pointer, options),
      options.timeoutMs ?? DEFAULT_SIGNER_TIMEOUT_MS,
      "The remote signer did not approve the connection in time",
    );
  } catch (error) {
    await signer.close().catch(() => {});
    ownedPool?.destroy();
    throw error;
  }

  return wrapBunker(signer, clientSecretKey, ownedPool);
};

/** Options of `createNostrConnectSession`. */
export interface NostrConnectOptions extends RemoteTransportOptions {
  /**
   * Relays the remote signer should answer on, at least one. This library
   * never picks relays for you.
   */
  relays: [string, ...string[]];
  /**
   * The connection secret in the URI.
   *
   * @defaultValue random
   */
  secret?: string;
}

/** A `nostrconnect://` URI plus `connect()`, from `createNostrConnectSession`. */
export type NostrConnectSession = {
  /** Show this to the user as a QR code or a copyable link. */
  uri: string;
  /** Persist this with the resulting signer's `bunkerUri` to resume later. */
  clientSecretKey: Uint8Array;
  /**
   * Resolves once the remote signer has approved the connection, and rejects
   * when the deadline passes. Call it once per session.
   */
  connect: (
    timeoutMsOrSignal?: number | AbortSignal,
  ) => Promise<RemoteNostrSigner>;
};

/**
 * Starts the client-initiated half of NIP-46: we mint a `nostrconnect://` URI
 * for the user to scan, then wait for the remote signer to reach out to us.
 *
 * URI generation is synchronous so the QR code can be rendered immediately;
 * nothing touches the network until `connect()` is awaited.
 */
export const createNostrConnectSession = (
  options: NostrConnectOptions,
): NostrConnectSession => {
  // TODO(1.0): throw instead of falling back (#34).
  let relays: string[] | undefined = options?.relays;
  if (!relays) {
    console.warn(
      `[better-auth-nostr] createNostrConnectSession without relays is deprecated and fails from 1.0; pass relays. Falling back to ${DEFAULT_NOSTR_CONNECT_RELAYS[0]}.`,
    );
    relays = DEFAULT_NOSTR_CONNECT_RELAYS;
  }
  if (relays.length === 0) {
    throw new Error(
      "createNostrConnectSession: at least one relay is required",
    );
  }

  const clientSecretKey = options?.clientSecretKey ?? generateSecretKey();
  const secret =
    options?.secret ?? bytesToHex(crypto.getRandomValues(new Uint8Array(16)));

  const uri = createNostrConnectURI({
    clientPubkey: derivePublicKey(clientSecretKey),
    relays,
    secret,
    perms: options?.perms ?? DEFAULT_PERMS,
    ...options?.metadata,
  });

  let started = false;

  return {
    uri,
    clientSecretKey,
    connect: async (timeoutMsOrSignal = DEFAULT_SIGNER_TIMEOUT_MS) => {
      if (started) {
        throw new Error(
          "This nostrconnect:// session is already connecting — create a new one",
        );
      }
      started = true;

      // A number reaches nostr-tools as `maxWait`, which only drives the EOSE
      // and connection timeouts and never rejects. `abort` is the only path
      // wired to sub.close() → onclose → reject, so convert to a signal.
      const signal =
        typeof timeoutMsOrSignal === "number"
          ? AbortSignal.timeout(timeoutMsOrSignal)
          : timeoutMsOrSignal;

      const ownedPool = options?.pool ? undefined : new SimplePool();
      // `fromURI` would leave its `switch_relays` request behind. Following the
      // answer replaces the subscription, which rejects every pending request,
      // so ask for it here and be done with it before the caller sends any.
      const params = {
        ...bunkerParams(options ?? {}, ownedPool),
        skipSwitchRelays: true,
        timeout: 3_000,
        authTimeout: 3_000,
      };
      try {
        const signer = await BunkerSigner.fromURI(
          clientSecretKey,
          uri,
          params,
          signal,
        );
        // `nostr-tools` 2.25.0 ignores both limits above.
        await withTimeout(signer.switchRelays(), 3_000).catch(() => {});
        params.timeout = params.authTimeout = 0;
        return wrapBunker(signer, clientSecretKey, ownedPool);
      } catch (error) {
        ownedPool?.destroy();
        throw error;
      }
    },
  };
};

/**
 * Remote signers round-trip through a relay and often wait on a human tapping
 * "approve". NIP-98 stamps `created_at` before signing, so a slow approval
 * yields a token the server rejects with a bare 401. Catch that here and say
 * what actually happened.
 */
export const assertFreshlySigned = (event: NostrEvent): NostrEvent => {
  const driftSeconds = Math.round(Date.now() / 1000) - event.created_at;
  const limit = NIP98_MAX_CLOCK_DRIFT_SECONDS - CLIENT_FRESHNESS_MARGIN_SECONDS;
  if (Math.abs(driftSeconds) < limit) return event;

  throw driftSeconds > 0
    ? new NostrClientError(
        NOSTR_ERROR_CODES.NOSTR_SIGNER_TOO_SLOW,
        `The signer took too long to approve the request (signed event is ${driftSeconds}s old, the server accepts ${NIP98_MAX_CLOCK_DRIFT_SECONDS}s). Try again.`,
      )
    : new NostrClientError(
        NOSTR_ERROR_CODES.NOSTR_SIGNER_CLOCK_SKEW,
        `The signer's clock is ${Math.abs(driftSeconds)}s ahead of this device, so the server will reject its signature. Check the clock on your signing device.`,
      );
};
