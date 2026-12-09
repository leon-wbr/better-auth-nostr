import type { BetterAuthPluginRegistry } from "@better-auth/core";
import { createAuthClient } from "better-auth/client";
import { describe, expectTypeOf, it } from "vitest";
import { nostrClient, type SignerSource } from "../src/client";
import { nostr } from "../src/index";
import type { Nostr, NostrMappedUser, NostrPubkey } from "../src/types";

describe("relay options at the type level", () => {
  it("exposes nostr.getProfile only when relays are configured", () => {
    const withRelays = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [nostrClient({ relays: ["wss://relay.example.com"] })],
    });
    expectTypeOf(withRelays.nostr.getProfile).toBeFunction();

    const withoutRelays = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [nostrClient()],
    });
    expectTypeOf(withoutRelays.nostr.signEvent).toBeFunction();
    // @ts-expect-error getProfile needs nostrClient({ relays })
    withoutRelays.nostr.getProfile;
  });

  it("rejects an empty relay list", () => {
    // @ts-expect-error relays must name at least one relay
    nostrClient({ relays: [] });
  });

  it("rejects an empty server relay list", () => {
    nostr({ relays: ["wss://relay.example.com"] });
    nostr();
    // @ts-expect-error relays must name at least one relay
    nostr({ relays: [] });
  });

  it("keeps identity and email out of mapProfileToUser", () => {
    expectTypeOf<NostrMappedUser["email"]>().toEqualTypeOf<undefined>();
    expectTypeOf<NostrMappedUser["emailVerified"]>().toEqualTypeOf<undefined>();
    expectTypeOf<NostrMappedUser["id"]>().toEqualTypeOf<undefined>();
    nostr({
      relays: ["wss://relay.example.com"],
      // @ts-expect-error email cannot be mapped from a kind 0 profile
      mapProfileToUser: () => ({ email: "alice@example.com" }),
    });
  });

  it("keeps signIn.nostr taking a signer source, not the endpoint's body", () => {
    const client = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [nostrClient()],
    });
    expectTypeOf(client.signIn.nostr)
      .parameter(0)
      .toEqualTypeOf<SignerSource | undefined>();
  });

  it("registers nostr in Better Auth's plugin registry", () => {
    expectTypeOf<
      BetterAuthPluginRegistry<unknown, unknown>["nostr"]["creator"]
    >().toEqualTypeOf<typeof nostr>();
  });

  it("names the row type NostrPubkey in $Infer, like passkey's Passkey", () => {
    const client = createAuthClient({
      baseURL: "http://localhost:3000",
      plugins: [nostrClient()],
    });
    expectTypeOf(client.$Infer.NostrPubkey).toEqualTypeOf<NostrPubkey>();
    expectTypeOf(client.$Infer.Nostr).toEqualTypeOf<NostrPubkey>();
  });

  it("keeps Nostr as an alias of the NostrPubkey row type", () => {
    expectTypeOf<Nostr>().toEqualTypeOf<NostrPubkey>();
    expectTypeOf<NostrPubkey["id"]>().toEqualTypeOf<string>();
  });
});
