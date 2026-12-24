import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type Event as NostrEvent,
  nip19,
  nip44,
} from "nostr-tools";
import { BunkerSigner } from "nostr-tools/nip46";
import { verifyEvent } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertFreshlySigned,
  createBunkerSigner,
  createExtensionSigner,
  createNostrConnectSession,
  createPrivateKeySigner,
  NIP98_MAX_CLOCK_DRIFT_SECONDS,
  resolveSigner,
} from "../src/signer";
import { makeKeypair } from "./helpers";

const template = {
  kind: 1,
  tags: [],
  content: "hello",
  created_at: Math.floor(Date.now() / 1000),
};

describe("createPrivateKeySigner", () => {
  it("exposes the pubkey of the given nsec", async () => {
    const sk = generateSecretKey();
    const signer = createPrivateKeySigner(nip19.nsecEncode(sk));
    expect(await signer.getPublicKey()).toBe(getPublicKey(sk));
  });

  it("produces a verifiable event", async () => {
    const sk = generateSecretKey();
    const signed = await createPrivateKeySigner(bytesToHex(sk)).signEvent(
      template,
    );
    expect(verifyEvent(signed)).toBe(true);
    expect(signed.pubkey).toBe(getPublicKey(sk));
  });

  it("rejects an invalid key eagerly", () => {
    expect(() => createPrivateKeySigner("not-an-nsec")).toThrow("Invalid NSEC");
  });
});

describe("resolveSigner", () => {
  it("prefers an explicit signer over an nsec", async () => {
    const sk = generateSecretKey();
    const custom = {
      getPublicKey: async () => "explicit",
      signEvent: async (t: typeof template) => finalizeEvent(t, sk),
    };
    const signer = await resolveSigner({
      signer: custom,
      nsec: nip19.nsecEncode(sk),
    });
    expect(await signer.getPublicKey()).toBe("explicit");
  });

  it("falls back to the nsec when no signer is given", async () => {
    const sk = generateSecretKey();
    const signer = await resolveSigner({ nsec: nip19.nsecEncode(sk) });
    expect(await signer.getPublicKey()).toBe(getPublicKey(sk));
  });

  it("throws an actionable error when nothing is available", async () => {
    await expect(resolveSigner()).rejects.toMatchObject({
      code: "NOSTR_NO_SIGNER",
    });
  });

  describe("in a browser without an extension yet", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("window", {});
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const injectExtension = () =>
      Object.assign(window, {
        nostr: { getPublicKey: async () => "late-pk", signEvent: vi.fn() },
      });

    it("waits for an extension that injects late", async () => {
      const resolving = resolveSigner();
      await vi.advanceTimersByTimeAsync(200);
      injectExtension();
      await vi.advanceTimersByTimeAsync(100);

      expect(await (await resolving).getPublicKey()).toBe("late-pk");
    });

    it("fails with NOSTR_NO_SIGNER once extensionWaitMs has passed", async () => {
      let settled = false;
      const resolving = resolveSigner({ extensionWaitMs: 300 }).finally(() => {
        settled = true;
      });
      const rejected = expect(resolving).rejects.toMatchObject({
        code: "NOSTR_NO_SIGNER",
      });

      await vi.advanceTimersByTimeAsync(250);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(100);
      await rejected;
    });

    it("waits about 500 ms by default", async () => {
      let settled = false;
      const resolving = resolveSigner().finally(() => {
        settled = true;
      });
      const rejected = expect(resolving).rejects.toMatchObject({
        code: "NOSTR_NO_SIGNER",
      });

      await vi.advanceTimersByTimeAsync(450);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(100);
      await rejected;
    });

    it("does not wait with extensionWaitMs: 0", async () => {
      await expect(resolveSigner({ extensionWaitMs: 0 })).rejects.toMatchObject(
        { code: "NOSTR_NO_SIGNER" },
      );
    });
  });
});

describe("createBunkerSigner input validation", () => {
  it("rejects an empty input", async () => {
    await expect(createBunkerSigner("  ")).rejects.toThrow(/bunker/i);
  });

  it("rejects a string that is neither a bunker URI nor a NIP-05", async () => {
    await expect(createBunkerSigner("totally-not-a-bunker")).rejects.toThrow(
      /bunker:\/\//,
    );
  });

  it("rejects a bunker URI without a relay, before opening a connection", async () => {
    const pubkey = makeKeypair().publicKey;
    await expect(createBunkerSigner(`bunker://${pubkey}`)).rejects.toThrow(
      /relay/i,
    );
  });
});

describe("createNostrConnectSession", () => {
  const relays: [string] = ["wss://relay.example.com"];

  it("builds a nostrconnect:// URI the signer can scan", () => {
    const session = createNostrConnectSession({
      relays: ["wss://relay.example.com"],
      perms: ["sign_event:27235"],
      metadata: { name: "Test App" },
    });

    const url = new URL(session.uri);
    expect(url.protocol).toBe("nostrconnect:");
    expect(url.hostname || url.pathname.replace(/\//g, "")).toBe(
      getPublicKey(session.clientSecretKey),
    );
    expect(url.searchParams.getAll("relay")).toEqual([
      "wss://relay.example.com",
    ]);
    expect(url.searchParams.get("secret")).toBeTruthy();
    expect(url.searchParams.get("perms")).toBe("sign_event:27235");
    expect(url.searchParams.get("name")).toBe("Test App");
  });

  it("falls back to the old default relay with a deprecation warning when relays are omitted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // @ts-expect-error relays are required; omitting them is deprecated
    const session = createNostrConnectSession();
    expect(new URL(session.uri).searchParams.getAll("relay")).toEqual([
      "wss://relay.nsec.app",
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/relays.*deprecated/),
    );

    vi.spyOn(BunkerSigner, "fromURI").mockRejectedValue(new Error("offline"));
    await expect(session.connect(50)).rejects.toThrow("offline");
  });

  it("does not warn when relays are passed", () => {
    const warn = vi.spyOn(console, "warn");
    createNostrConnectSession({ relays: ["wss://relay.example.com"] });
    expect(warn).not.toHaveBeenCalled();
  });

  it("reuses a caller-supplied client key so sessions can be persisted", () => {
    const clientSecretKey = generateSecretKey();
    const session = createNostrConnectSession({ relays, clientSecretKey });
    expect(bytesToHex(session.clientSecretKey)).toBe(
      bytesToHex(clientSecretKey),
    );
  });

  it("mints a fresh secret per session", () => {
    const secretOf = (uri: string) => new URL(uri).searchParams.get("secret");
    expect(secretOf(createNostrConnectSession({ relays }).uri)).not.toBe(
      secretOf(createNostrConnectSession({ relays }).uri),
    );
  });

  it("rejects an empty relay list rather than emitting an unusable URI", () => {
    // @ts-expect-error relays must name at least one relay
    expect(() => createNostrConnectSession({ relays: [] })).toThrow(/relay/i);
  });
});

/**
 * Stands in for a relay pool. `subscribe` hands back a closer and never
 * delivers a response, which is what an offline bunker looks like from here.
 * The abort wiring mirrors abstract-relay's: aborting closes the subscription,
 * which fires `onclose`.
 */
const stubPool = (onSubscribe?: (params: any) => void) => {
  const pool: any = {
    destroyed: false,
    subscribe: (_relays: string[], _filter: unknown, params: any) => {
      onSubscribe?.(params);
      params?.abort?.addEventListener?.("abort", () =>
        params.onclose?.("aborted"),
      );
      return { close: () => {} };
    },
    publish: () => [Promise.resolve("ok")],
    destroy: () => {
      pool.destroyed = true;
    },
  };
  return pool;
};

const bunkerUriFor = (pubkey: string) =>
  `bunker://${pubkey}?relay=wss://relay.example.com`;

describe("remote signer timeouts", () => {
  it("gives up on a bunker that never answers instead of hanging", async () => {
    const pool = stubPool();
    const pubkey = makeKeypair().publicKey;

    await expect(
      createBunkerSigner(bunkerUriFor(pubkey), { pool, timeoutMs: 50 }),
    ).rejects.toThrow(
      expect.objectContaining({ code: "NOSTR_SIGNER_TIMEOUT" }),
    );
  });

  it("leaves a caller-supplied pool open after a failed connect", async () => {
    const pool = stubPool();
    const pubkey = makeKeypair().publicKey;

    await createBunkerSigner(bunkerUriFor(pubkey), {
      pool,
      timeoutMs: 50,
    }).catch(() => {});

    expect(pool.destroyed).toBe(false);
  });

  it("converts a numeric connect() deadline into an AbortSignal", async () => {
    // A number reaches nostr-tools as `maxWait`, which never rejects; only
    // `abort` is wired to a close-and-reject path.
    let seen: any;
    const pool = stubPool((params) => {
      seen = params;
    });
    const session = createNostrConnectSession({
      relays: ["wss://relay.example.com"],
      pool,
    });

    await expect(session.connect(50)).rejects.toThrow();
    expect(seen.abort).toBeInstanceOf(AbortSignal);
    expect(seen.maxWait).toBeUndefined();
  });

  it("rejects a second connect() on the same session", async () => {
    const session = createNostrConnectSession({
      relays: ["wss://relay.example.com"],
      pool: stubPool(),
    });

    await session.connect(50).catch(() => {});
    await expect(session.connect(50)).rejects.toThrow(/already connecting/i);
  });
});

describe("a remote signer that answers late", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A pool with a NIP-46 signer behind it; the test sends its replies. */
  const signerPool = () => {
    const secretKey = generateSecretKey();
    const pubkey = getPublicKey(secretKey);
    const keyFor = (client: string) =>
      nip44.getConversationKey(secretKey, client);
    const subs = new Set<any>();
    const requests: { id: string; method: string }[] = [];
    const send = (client: string, message: object) => {
      const content = nip44.encrypt(JSON.stringify(message), keyFor(client));
      for (const sub of [...subs]) sub.onevent({ pubkey, content });
    };
    const pool: any = {
      subscribe: (_relays: string[], _filter: unknown, sub: any) => {
        subs.add(sub);
        return {
          close: () => {
            if (subs.delete(sub)) queueMicrotask(() => sub.onclose?.("closed"));
          },
        };
      },
      publish: (_relays: string[], event: NostrEvent) => {
        const request = JSON.parse(
          nip44.decrypt(event.content, keyFor(event.pubkey)),
        );
        requests.push(request);
        if (request.method === "connect")
          send(event.pubkey, { id: request.id, result: "ack" });
        return [Promise.resolve("ok")];
      },
    };
    const idOf = (method: string) =>
      requests.find((request) => request.method === method)?.id;
    return { pool, pubkey, send, idOf };
  };

  it("waits past 5 minutes for an approval behind an auth URL", async () => {
    vi.useFakeTimers();
    const { pool, pubkey, send, idOf } = signerPool();
    const onAuthUrl = vi.fn();
    const signer = await createBunkerSigner(bunkerUriFor(pubkey), {
      pool,
      onAuthUrl,
    });
    const failed = vi.fn();
    void signer.signEvent(template).catch(failed);
    const error = "https://signer.example.com";
    send(getPublicKey(signer.clientSecretKey), {
      id: idOf("sign_event"),
      result: "auth_url",
      error,
    });
    expect(onAuthUrl).toHaveBeenCalledWith(error);

    await vi.advanceTimersByTimeAsync(600_000);
    expect(failed).not.toHaveBeenCalled();
  });

  it.each([
    [2_000, "other.example.com"],
    [60_000, "example.com"],
  ])("keeps a pending signature when switch_relays is answered after %i ms", async (delay, relay) => {
    vi.useFakeTimers();
    const { pool, send, idOf } = signerPool();
    const session = createNostrConnectSession({
      relays: ["wss://relay.example.com"],
      secret: "s3cret",
      pool,
    });
    const client = getPublicKey(session.clientSecretKey);
    const failed = vi.fn();
    const connecting = session.connect(new AbortController().signal);
    void connecting.then((signer) => signer.signEvent(template)).catch(failed);
    send(client, { id: "0", result: "s3cret" });
    await vi.advanceTimersByTimeAsync(delay);
    send(client, {
      id: idOf("switch_relays"),
      result: JSON.stringify(["wss://other.example.com"]),
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(idOf("sign_event")).toBeDefined();
    expect(failed).not.toHaveBeenCalled();
    expect((await connecting).bunkerUri).toContain(relay);
  });
});

describe("assertFreshlySigned", () => {
  // Only Date is faked: relay and signer timeouts still need real timers.
  const NOW_SECONDS = 1_800_000_000;
  const TOO_SLOW = expect.objectContaining({ code: "NOSTR_SIGNER_TOO_SLOW" });
  const CLOCK_SKEW = expect.objectContaining({
    code: "NOSTR_SIGNER_CLOCK_SKEW",
  });
  const LIMIT = NIP98_MAX_CLOCK_DRIFT_SECONDS - 5;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW_SECONDS * 1000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const at = (offsetSeconds: number) =>
    ({ created_at: NOW_SECONDS - offsetSeconds }) as any;

  it("accepts an event signed just now", () => {
    expect(assertFreshlySigned(at(0))).toBeDefined();
  });

  it("accepts an event one second inside the window", () => {
    expect(assertFreshlySigned(at(LIMIT - 1))).toBeDefined();
  });

  it("rejects an event exactly at the window edge, leaving room for transit", () => {
    expect(() => assertFreshlySigned(at(LIMIT))).toThrow(TOO_SLOW);
  });

  it("rejects well before the server's own limit", () => {
    expect(LIMIT).toBeLessThan(NIP98_MAX_CLOCK_DRIFT_SECONDS);
    expect(() =>
      assertFreshlySigned(at(NIP98_MAX_CLOCK_DRIFT_SECONDS - 1)),
    ).toThrow(TOO_SLOW);
  });

  it("accepts a signer clock one second inside the future window", () => {
    expect(assertFreshlySigned(at(-(LIMIT - 1)))).toBeDefined();
  });

  it("names the clock, not the approval, when the signer runs ahead", () => {
    expect(() => assertFreshlySigned(at(-LIMIT))).toThrow(CLOCK_SKEW);
    expect(() => assertFreshlySigned(at(-120))).toThrow(CLOCK_SKEW);
  });

  it("rounds the current time to the nearest second", () => {
    vi.setSystemTime(NOW_SECONDS * 1000 + 499);
    expect(assertFreshlySigned(at(LIMIT - 1))).toBeDefined();
    vi.setSystemTime(NOW_SECONDS * 1000 + 500);
    expect(() => assertFreshlySigned(at(LIMIT - 1))).toThrow(TOO_SLOW);
  });
});

describe("createExtensionSigner", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const signed = { ...template, id: "id", pubkey: "pk", sig: "sig" };

  it("returns null when there is no window", () => {
    expect(createExtensionSigner()).toBeNull();
  });

  it("returns null when window.nostr cannot sign", () => {
    vi.stubGlobal("window", { nostr: { getPublicKey: () => "pk" } });
    expect(createExtensionSigner()).toBeNull();
  });

  it("delegates getPublicKey to window.nostr, sync or async", async () => {
    vi.stubGlobal("window", {
      nostr: { getPublicKey: () => "sync-pk", signEvent: vi.fn() },
    });
    expect(await createExtensionSigner()?.getPublicKey()).toBe("sync-pk");

    vi.stubGlobal("window", {
      nostr: { getPublicKey: async () => "async-pk", signEvent: vi.fn() },
    });
    expect(await createExtensionSigner()?.getPublicKey()).toBe("async-pk");
  });

  it("passes the event template to signEvent and returns its result", async () => {
    const signEvent = vi.fn().mockResolvedValue(signed);
    vi.stubGlobal("window", { nostr: { getPublicKey: vi.fn(), signEvent } });

    await expect(createExtensionSigner()?.signEvent(template)).resolves.toBe(
      signed,
    );
    expect(signEvent).toHaveBeenCalledExactlyOnceWith(template);
  });

  it("propagates the extension's rejections", async () => {
    vi.stubGlobal("window", {
      nostr: {
        getPublicKey: vi.fn().mockRejectedValue(new Error("locked")),
        signEvent: vi.fn().mockRejectedValue(new Error("user denied")),
      },
    });
    const signer = createExtensionSigner();
    await expect(signer?.getPublicKey()).rejects.toThrow("locked");
    await expect(signer?.signEvent(template)).rejects.toThrow("user denied");
  });

  it("is what resolveSigner falls back to", async () => {
    vi.stubGlobal("window", {
      nostr: { getPublicKey: () => "ext-pk", signEvent: vi.fn() },
    });
    expect(await (await resolveSigner()).getPublicKey()).toBe("ext-pk");
  });
});

describe("signers returned by createBunkerSigner and connect()", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const signed = { ...template, id: "id", pubkey: "pk", sig: "sig" };

  const fakeBunker = () => {
    const bunker = {
      bp: {
        pubkey: makeKeypair().publicKey,
        relays: ["wss://relay.example.com"],
        secret: null as string | null,
      },
      sendRequest: vi.fn().mockResolvedValue("ack"),
      getPublicKey: vi.fn().mockResolvedValue("remote-pk"),
      signEvent: vi.fn().mockResolvedValue(signed),
      close: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      switchRelays: vi.fn().mockResolvedValue(false),
    };
    vi.spyOn(BunkerSigner, "fromBunker").mockReturnValue(bunker as never);
    return bunker;
  };

  const connect = (options = {}) =>
    createBunkerSigner(bunkerUriFor(makeKeypair().publicKey), options);

  it("sends connect with the default perms, then delegates to the bunker", async () => {
    const bunker = fakeBunker();
    const signer = await connect({ pool: stubPool() });

    expect(bunker.sendRequest).toHaveBeenCalledWith("connect", [
      expect.any(String),
      "",
      "sign_event:27235",
      "{}",
    ]);
    expect(await signer.getPublicKey()).toBe("remote-pk");
    expect(await signer.signEvent(template)).toBe(signed);
    expect(bunker.signEvent).toHaveBeenCalledExactlyOnceWith(template);
  });

  it("propagates remote signing errors", async () => {
    const bunker = fakeBunker();
    const signer = await connect({ pool: stubPool() });
    bunker.signEvent.mockRejectedValue(new Error("rejected by signer"));
    bunker.getPublicKey.mockRejectedValue(new Error("offline"));

    await expect(signer.signEvent(template)).rejects.toThrow(
      "rejected by signer",
    );
    await expect(signer.getPublicKey()).rejects.toThrow("offline");
  });

  it("exposes the client key it was given", async () => {
    fakeBunker();
    const clientSecretKey = generateSecretKey();
    const signer = await connect({ pool: stubPool(), clientSecretKey });
    expect(signer.clientSecretKey).toBe(clientSecretKey);
  });

  it("reads bunkerUri live, so relays rewritten after the handshake show up", async () => {
    const bunker = fakeBunker();
    const signer = await connect({ pool: stubPool() });
    expect(signer.bunkerUri).toContain("relay.example.com");

    bunker.bp.relays = ["wss://other.example.com"];
    expect(signer.bunkerUri).toContain("other.example.com");
    expect(signer.bunkerUri).not.toContain("relay.example.com");
  });

  it("close() closes the bunker but leaves a caller-supplied pool open", async () => {
    const bunker = fakeBunker();
    const pool = stubPool();
    const signer = await connect({ pool });

    await signer.close();
    expect(bunker.close).toHaveBeenCalledOnce();
    expect(pool.destroyed).toBe(false);
  });

  it("close() also destroys a pool it opened itself", async () => {
    const bunker = fakeBunker();
    const destroy = vi
      .spyOn((await import("nostr-tools/pool")).SimplePool.prototype, "destroy")
      .mockImplementation(() => {});
    const signer = await connect();

    await signer.close();
    expect(bunker.close).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("close() does not destroy the pool if closing the bunker fails", async () => {
    const bunker = fakeBunker();
    bunker.close.mockRejectedValue(new Error("close failed"));
    const pool = stubPool();
    const signer = await connect({ pool });

    await expect(signer.close()).rejects.toThrow("close failed");
    expect(pool.destroyed).toBe(false);
  });

  it("logout() sends NIP-46 logout, then closes the bunker and its own pool", async () => {
    const bunker = fakeBunker();
    const destroy = vi
      .spyOn((await import("nostr-tools/pool")).SimplePool.prototype, "destroy")
      .mockImplementation(() => {});
    const signer = await connect();

    await signer.logout();
    expect(bunker.logout).toHaveBeenCalledOnce();
    expect(bunker.close).toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("logout() still closes when the signer refuses, and reports the refusal", async () => {
    const bunker = fakeBunker();
    bunker.logout.mockRejectedValue(new Error("result is not ack: nope"));
    const signer = await connect({ pool: stubPool() });

    await expect(signer.logout()).rejects.toThrow("result is not ack");
    expect(bunker.close).toHaveBeenCalledOnce();
  });

  it("logout() times out on a signer that never answers, and closes anyway", async () => {
    const bunker = fakeBunker();
    bunker.logout.mockReturnValue(new Promise(() => {}));
    const signer = await connect({ pool: stubPool() });

    await expect(signer.logout(20)).rejects.toMatchObject({
      code: "NOSTR_SIGNER_TIMEOUT",
    });
    expect(bunker.close).toHaveBeenCalledOnce();
  });

  it.each([
    "createBunkerSigner",
    "createNostrConnectSession",
  ])("logout() on a silent signer from %s waits the documented 5 minutes", async (source) => {
    const pool = stubPool();
    vi.spyOn(BunkerSigner.prototype, "sendRequest").mockResolvedValueOnce(
      "ack",
    );
    vi.spyOn(BunkerSigner, "fromURI").mockImplementation(
      async (clientSecretKey, _uri, params) => {
        const signer = BunkerSigner.fromBunker(
          clientSecretKey,
          {
            pubkey: makeKeypair().publicKey,
            relays: ["wss://relay.example.com"],
            secret: null,
          },
          params,
        );
        await signer.sendRequest("connect", []);
        vi.mocked(signer.sendRequest).mockResolvedValueOnce("null");
        return signer;
      },
    );
    const signer =
      source === "createBunkerSigner"
        ? await connect({ pool })
        : await createNostrConnectSession({
            relays: ["wss://relay.example.com"],
            pool,
          }).connect();

    vi.useFakeTimers();
    try {
      const failed = vi.fn();
      signer.logout().catch(failed);
      await vi.advanceTimersByTimeAsync(299_999);
      expect(failed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(failed).toHaveBeenCalledWith(
        expect.objectContaining({ code: "NOSTR_SIGNER_TIMEOUT" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("wraps the signer from a nostrconnect session the same way", async () => {
    const bunker = fakeBunker();
    vi.spyOn(BunkerSigner, "fromURI").mockResolvedValue(bunker as never);
    const session = createNostrConnectSession({
      relays: ["wss://relay.example.com"],
      pool: stubPool(),
    });

    const signer = await session.connect(1000);
    expect(signer.clientSecretKey).toBe(session.clientSecretKey);
    expect(await signer.signEvent(template)).toBe(signed);
  });
});
