import { type EventTemplate, finalizeEvent } from "nostr-tools";
import { getToken } from "nostr-tools/nip98";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NIP98_MAX_CLOCK_DRIFT_SECONDS as WINDOW } from "../src/signer";
import {
  cookiesFromResponse,
  createTestAuth,
  issueNonce,
  type Keypair,
  makeKeypair,
  performLogin,
  TEST_BASE_URL,
  type TestAuth,
} from "./helpers";

/**
 * The checks every NIP-98 endpoint has to make before trusting a request.
 * Both endpoints run the same table, so a check dropped from either fails here.
 */
type Endpoint = "/sign-in/nostr" | "/nostr/add-pubkey";

const ENDPOINTS: Endpoint[] = ["/sign-in/nostr", "/nostr/add-pubkey"];

type TokenOptions = {
  url?: string;
  method?: string;
  payload?: Record<string, unknown>;
  createdAtOffset?: number;
  /** Changes the event before it is signed. */
  edit?: (event: EventTemplate) => EventTemplate;
  /** Swaps in the signature the same key made over another event. */
  foreignSignature?: boolean;
};

const signToken = (
  keypair: Keypair,
  path: Endpoint,
  nonce: string,
  {
    url = `${TEST_BASE_URL}${path}`,
    method = "post",
    payload = { nonce },
    createdAtOffset = 0,
    edit = (event) => event,
    foreignSignature = false,
  }: TokenOptions = {},
) =>
  getToken(
    url,
    method,
    (event) => {
      const signed = finalizeEvent(
        edit({ ...event, created_at: event.created_at + createdAtOffset }),
        keypair.secretKey,
      );
      if (!foreignSignature) return signed;
      const other = finalizeEvent(
        { ...event, content: "another event" },
        keypair.secretKey,
      );
      return { ...signed, sig: other.sig };
    },
    true,
    payload,
  );

/** Sends one request to `path`, signed in first when the endpoint needs a session. */
const call = async (
  auth: TestAuth,
  path: Endpoint,
  { nonce, authorization }: { nonce: string; authorization?: string },
) => {
  const headers =
    path === "/nostr/add-pubkey"
      ? cookiesFromResponse(await performLogin(auth, makeKeypair()))
      : new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  const request = { body: { nonce }, headers, asResponse: true } as const;
  const res =
    path === "/sign-in/nostr"
      ? await auth.api.signInNostr(request)
      : await auth.api.addPubkey(request);
  const body = (await res.json()) as { code?: string };
  return { status: res.status, code: body.code };
};

afterEach(() => {
  vi.useRealTimers();
});

describe.each(ENDPOINTS)("NIP-98 checks on %s", (path) => {
  it.each<[string, TokenOptions]>([
    ["signed now", {}],
    [`signed ${WINDOW - 1} seconds ago`, { createdAtOffset: 1 - WINDOW }],
    [`signed ${WINDOW - 1} seconds ahead`, { createdAtOffset: WINDOW - 1 }],
  ])("accepts a token %s", async (_, options) => {
    // Frozen, so signing and checking can't fall either side of a second.
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = createTestAuth();
    const keypair = makeKeypair();
    const nonce = await issueNonce(auth, keypair);

    const res = await call(auth, path, {
      nonce,
      authorization: await signToken(keypair, path, nonce, options),
    });
    expect(res.status).toBe(200);
  });

  it.each([-55, 55])("tolerates a signer clock %i s off", async (offset) => {
    const auth = createTestAuth();
    const keypair = makeKeypair();
    const nonce = await issueNonce(auth, keypair);

    const res = await call(auth, path, {
      nonce,
      authorization: await signToken(keypair, path, nonce, {
        createdAtOffset: offset,
      }),
    });
    expect(res.status).toBe(200);
  });

  it("rejects a missing Authorization header with 400", async () => {
    const auth = createTestAuth();
    const nonce = await issueNonce(auth, makeKeypair());

    const res = await call(auth, path, { nonce });
    expect(res).toEqual({ status: 400, code: "NOSTR_MISSING_TOKEN" });
  });

  it("rejects a blank nonce with 400", async () => {
    const auth = createTestAuth();
    const keypair = makeKeypair();

    const res = await call(auth, path, {
      nonce: "   ",
      authorization: await signToken(keypair, path, "   "),
    });
    expect(res).toEqual({ status: 400, code: "NOSTR_INVALID_NONCE" });
  });

  it("rejects a token that is not a NIP-98 token with 400", async () => {
    const auth = createTestAuth();
    const nonce = await issueNonce(auth, makeKeypair());

    const res = await call(auth, path, {
      nonce,
      authorization: "Nostr bm90IGpzb24=",
    });
    expect(res).toEqual({ status: 400, code: "NOSTR_INVALID_TOKEN" });
  });

  it.each<[string, string, (nonce: string, path: Endpoint) => TokenOptions]>([
    [
      "signed for another URL",
      "NOSTR_INVALID_EVENT",
      () => ({ url: "https://evil.example/api/auth/sign-in/nostr" }),
    ],
    [
      "signed for the other endpoint",
      "NOSTR_INVALID_EVENT",
      (_, path) => ({
        url: `${TEST_BASE_URL}${path === "/sign-in/nostr" ? "/nostr/add-pubkey" : "/sign-in/nostr"}`,
      }),
    ],
    [
      "signed for another method",
      "NOSTR_INVALID_EVENT",
      () => ({ method: "get" }),
    ],
    [
      "signed over another payload",
      "NOSTR_INVALID_EVENT",
      () => ({ payload: { nonce: "some-other-nonce" } }),
    ],
    [
      "whose signature belongs to another event",
      "NOSTR_INVALID_EVENT",
      () => ({ foreignSignature: true }),
    ],
    [
      "of another kind",
      "NOSTR_INVALID_EVENT",
      () => ({ edit: (event) => ({ ...event, kind: 1 }) }),
    ],
    [
      "without a payload tag",
      "NOSTR_INVALID_EVENT",
      () => ({
        edit: (event) => ({
          ...event,
          tags: event.tags.filter(([name]) => name !== "payload"),
        }),
      }),
    ],
    [
      `signed ${WINDOW} seconds ago`,
      "NOSTR_EVENT_EXPIRED",
      () => ({ createdAtOffset: -WINDOW }),
    ],
    [
      `signed ${WINDOW} seconds ahead`,
      "NOSTR_EVENT_EXPIRED",
      () => ({ createdAtOffset: WINDOW }),
    ],
  ])("rejects a token %s with 401 %s and keeps the nonce", async (_, code, options) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = createTestAuth();
    const keypair = makeKeypair();
    const nonce = await issueNonce(auth, keypair);

    const rejected = await call(auth, path, {
      nonce,
      authorization: await signToken(
        keypair,
        path,
        nonce,
        options(nonce, path),
      ),
    });
    expect(rejected).toEqual({ status: 401, code });

    // A rejected signature must not burn the nonce for the real request.
    const accepted = await call(auth, path, {
      nonce,
      authorization: await signToken(keypair, path, nonce),
    });
    expect(accepted.status).toBe(200);
  });

  it("rejects a nonce past its nonceTtlMs with 401", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = createTestAuth({ nonceTtlMs: 60_000 });
    const keypair = makeKeypair();
    const nonce = await issueNonce(auth, keypair);

    vi.setSystemTime(Date.now() + 60_001);
    const res = await call(auth, path, {
      nonce,
      authorization: await signToken(keypair, path, nonce),
    });
    expect(res).toEqual({ status: 401, code: "NOSTR_INVALID_NONCE" });
  });

  it("accepts a nonce just inside its nonceTtlMs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const auth = createTestAuth({ nonceTtlMs: 60_000 });
    const keypair = makeKeypair();
    const nonce = await issueNonce(auth, keypair);

    vi.setSystemTime(Date.now() + 59_000);
    const res = await call(auth, path, {
      nonce,
      authorization: await signToken(keypair, path, nonce),
    });
    expect(res.status).toBe(200);
  });

  it("rejects a nonce issued for another pubkey with 401", async () => {
    const auth = createTestAuth();
    const keypair = makeKeypair();
    const nonce = await issueNonce(auth, makeKeypair());

    const res = await call(auth, path, {
      nonce,
      authorization: await signToken(keypair, path, nonce),
    });
    expect(res).toEqual({ status: 401, code: "NOSTR_INVALID_NONCE" });
  });
});
