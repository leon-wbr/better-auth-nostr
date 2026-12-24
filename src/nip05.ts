import {
  classifyHost,
  isPublicRoutableHost,
} from "@better-auth/core/utils/host";
import { NIP05_REGEX } from "nostr-tools/nip05";

export const DEFAULT_NIP05_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

/** Rejects once `signal` aborts; `dns.lookup` takes no signal of its own. */
const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });

/**
 * `getaddrinfo` keeps one of libuv's four threads (shared with `fs` and
 * `crypto`) until the resolver answers, also after our timeout, so at most two
 * lookups run at once and the rest wait for a slot.
 */
const MAX_PENDING_LOOKUPS = 2;
const pendingLookups = new Set<Promise<void>>();

/**
 * Whether a host resolves to an address Better Auth's host classifier does not
 * count as public (loopback, private, link-local, CGNAT, multicast, reserved),
 * or `null` without `node:dns` (Deno Deploy, Workers without `nodejs_compat`),
 * where `allowedDomains` is the only boundary. Rejects at `signal`, waiting for
 * a slot included. The fetch resolves the host again, so DNS rebinding can
 * still get past it.
 */
const loadPrivateHostCheck = async () => {
  try {
    const { lookup } = await import("node:dns/promises");
    return async (host: string, signal: AbortSignal) => {
      const timedOut = aborted(signal);
      while (pendingLookups.size >= MAX_PENDING_LOOKUPS) {
        await Promise.race([...pendingLookups, timedOut]);
      }
      const addresses = lookup(host, { all: true });
      const free = () => void pendingLookups.delete(settled);
      const settled: Promise<void> = addresses.then(free, free);
      pendingLookups.add(settled);
      return (await Promise.race([addresses, timedOut])).some(
        ({ address }) => !isPublicRoutableHost(address),
      );
    };
  } catch {
    return null;
  }
};
let privateHostCheck: ReturnType<typeof loadPrivateHostCheck> | undefined;

const readCapped = async (body: ReadableStream<Uint8Array>) => {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
};

/**
 * Checks a NIP-05 claim against the domain's `nostr.json` without nostr-tools'
 * process-wide fetch. Resolves to the normalized `name@domain` when it maps to
 * `pubkey`, to `false` when the document answers otherwise, and to `null` when
 * it could not be checked: a refused claim or host, a timeout, any other failure.
 */
export const verifyNip05 = async (
  claim: string,
  pubkey: string,
  {
    allowedDomains,
    timeoutMs,
  }: { allowedDomains?: readonly string[]; timeoutMs: number },
): Promise<string | false | null> => {
  try {
    const [, local = "_", host] = claim.trim().match(NIP05_REGEX) ?? [];
    if (!host) return null;
    const name = local.toLowerCase();
    const domain = host.toLowerCase();
    if (
      allowedDomains &&
      !allowedDomains.some((allowed) => allowed.toLowerCase() === domain)
    ) {
      return null;
    }
    const url = new URL(`https://${domain}/.well-known/nostr.json`);
    const { literal, kind } = classifyHost(url.hostname);
    if (literal !== "fqdn" || kind !== "public") return null;
    privateHostCheck ??= loadPrivateHostCheck();
    const signal = AbortSignal.timeout(timeoutMs);
    if (await (await privateHostCheck)?.(url.hostname, signal)) return null;

    url.searchParams.set("name", name);
    const res = await fetch(url, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal,
    });
    if (res.status !== 200 || !res.body) return null;
    const text = await readCapped(res.body);
    if (text === null) return null;
    const names = JSON.parse(text)?.names;
    if (typeof names !== "object" || names === null) return null;
    const mapped = names[name];
    return typeof mapped === "string" &&
      mapped.toLowerCase() === pubkey.toLowerCase()
      ? `${name}@${domain}`
      : false;
  } catch {
    return null;
  }
};
