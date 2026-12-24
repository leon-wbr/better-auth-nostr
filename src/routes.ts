import type { AuthContext } from "@better-auth/core";
import {
  getCurrentAdapter,
  runWithTransaction,
} from "@better-auth/core/context";
import type { DBAdapter } from "@better-auth/core/db/adapter";
import { createPlaceholderEmail } from "@better-auth/core/utils/email";
import {
  BASE_ERROR_CODES,
  BetterAuthError,
  type GenericEndpointContext,
  type RawError,
  type User,
} from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  freshSessionMiddleware,
  sensitiveSessionMiddleware,
  sessionMiddleware,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import {
  parseAdditionalUserInputFromProviderProfile,
  parseSessionOutput,
  parseUserOutput,
} from "better-auth/db";
import { nip19 } from "nostr-tools";
import { unpackEventFromToken, validateEvent } from "nostr-tools/nip98";
import * as z from "zod";
import {
  endpointURL,
  NIP98_MAX_CLOCK_DRIFT_SECONDS,
  NOSTR_PATHS,
} from "./endpoints";
import { NOSTR_ERROR_CODES } from "./error-codes";
import { fetchProfile, type NostrProfile } from "./profile";
import type {
  NostrMappedUser,
  NostrOptions,
  NostrPubkey,
  NostrPubkeyListItem,
} from "./types";

const DEFAULT_NONCE_TTL = 5 * 60 * 1000;
const PUBKEY_REGEX = /^[a-f0-9]{64}$/i;

const createDefaultNonce = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const VERIFICATION_PREFIX = "nostr:";
/** Fits Better Auth's 255-character verification identifier with the prefix. */
const NONCE_REGEX = /^[A-Za-z0-9_-]{8,249}$/;

/**
 * Each nonce gets its own verification row, keyed by the nonce and holding
 * the pubkey it was issued for, so nonces for one pubkey don't replace each
 * other.
 */
const verificationKey = (nonce: string) => `${VERIFICATION_PREFIX}${nonce}`;

/**
 * Consumes the nonce exactly once and checks that it was issued for the
 * pubkey that signed the event.
 */
const consumeNonce = async (
  ctx: GenericEndpointContext,
  nonce: string,
  pubkey: string,
) => {
  const verification =
    await ctx.context.internalAdapter.consumeVerificationValue(
      verificationKey(nonce),
    );
  if (!verification || verification.value !== pubkey.toLowerCase()) {
    throw APIError.from("UNAUTHORIZED", NOSTR_ERROR_CODES.NOSTR_INVALID_NONCE);
  }
};

/**
 * Runs every check a NIP-98 request has to pass before it is trusted: a
 * token in the Authorization header, a nonce in the body, a valid event
 * signed for this endpoint's URL, method and body, and a nonce that was
 * issued for the signer and is consumed here, once. Returns the signer.
 */
const verifyNip98Request = async (
  ctx: GenericEndpointContext & { body: { nonce: string } },
  path: typeof NOSTR_PATHS.login | typeof NOSTR_PATHS.addPubkey,
  legacyPath?: typeof NOSTR_PATHS.legacyLogin,
): Promise<string> => {
  const token = ctx.headers?.get("authorization");
  if (!token) {
    throw APIError.from("BAD_REQUEST", NOSTR_ERROR_CODES.NOSTR_MISSING_TOKEN);
  }

  const nonce = ctx.body.nonce.trim();
  if (!nonce) {
    throw APIError.from("BAD_REQUEST", NOSTR_ERROR_CODES.NOSTR_INVALID_NONCE);
  }

  const event = await unpackEventFromToken(token).catch(() => {
    throw APIError.from("BAD_REQUEST", NOSTR_ERROR_CODES.NOSTR_INVALID_TOKEN);
  });

  // Checked here against the constant the client shares, with nostr-tools'
  // rounding, so the window does not depend on the nostr-tools version.
  if (
    typeof event.created_at === "number" &&
    !(
      Math.abs(Math.round(Date.now() / 1000) - event.created_at) <
      NIP98_MAX_CLOCK_DRIFT_SECONDS
    )
  ) {
    throw APIError.from("UNAUTHORIZED", NOSTR_ERROR_CODES.NOSTR_EVENT_EXPIRED);
  }

  const validateFor = (signedPath: string) =>
    validateEvent(event, endpointURL(ctx.context.baseURL, signedPath), "post", {
      nonce,
    });
  await validateFor(path)
    .catch((error) =>
      legacyPath ? validateFor(legacyPath) : Promise.reject(error),
    )
    .catch(() => {
      throw APIError.from(
        "UNAUTHORIZED",
        NOSTR_ERROR_CODES.NOSTR_INVALID_EVENT,
      );
    });

  await consumeNonce(ctx, nonce, event.pubkey);
  return event.pubkey;
};

/**
 * The schema key of the pubkey model. Adapter calls use schema keys and Better
 * Auth maps them to the configured `modelName` and `fields`.
 */
const MODEL = "nostrPubkey";

const findPubkeyRow = (ctx: GenericEndpointContext, pubkey: string) =>
  ctx.context.adapter.findOne<NostrPubkey>({
    model: MODEL,
    where: [{ field: "publicKey", value: pubkey }],
  });

/** The account row that registers a pubkey with Better Auth's core model. */
const PROVIDER_ID = "nostr";

/**
 * Better Auth 1.7.0 to 1.7.2 require an `issuer` on every account row, unique
 * with `accountId`; later versions have no such column and drop the field.
 */
const nostrAccount = (accountId: string, userId: string) => ({
  providerId: PROVIDER_ID,
  issuer: `local:${PROVIDER_ID}`,
  accountId,
  userId,
});

/**
 * Creates the pubkey row and its account row, inside the caller's
 * transaction when there is one.
 */
const createPubkey = async (
  ctx: GenericEndpointContext,
  data: Pick<NostrPubkey, "publicKey" | "userId" | "name">,
) => {
  const adapter = await getCurrentAdapter(ctx.context.adapter);
  const row = await adapter.create<NostrPubkey>({
    model: MODEL,
    data: { ...data, createdAt: new Date() },
  });
  await ctx.context.internalAdapter.createAccount(
    nostrAccount(data.publicKey, data.userId),
  );
  return row;
};

/**
 * Best effort, so a database that has not been migrated for the column yet
 * still signs in.
 */
const touchPubkey = async (ctx: GenericEndpointContext, id: string) => {
  try {
    await ctx.context.adapter.update({
      model: MODEL,
      where: [{ field: "id", value: id }],
      update: { lastUsedAt: new Date() },
    });
  } catch (error) {
    ctx.context.logger.warn("Could not record the pubkey's last use", error);
  }
};

/** Keeps the pubkey rows in step when Better Auth deletes a nostr account. */
export const removePubkeysOfAccount = async (
  adapter: DBAdapter,
  account: { providerId: string; accountId: string; userId: string },
) => {
  if (account.providerId !== PROVIDER_ID) return;
  await (await getCurrentAdapter(adapter)).deleteMany({
    model: MODEL,
    where: [
      { field: "publicKey", value: account.accountId },
      { field: "userId", value: account.userId },
    ],
  });
};

/**
 * Gives the user's keys linked before 0.8 the account row every key has now.
 * Runs per user (on sign-in and before removing a key) so a large install
 * isn't scanned at startup.
 *
 * @deprecated TODO(1.0): remove (#69). Installs upgrading to 1.0 must have
 * run a 0.x release with it, or the SQL in the upgrade guide (#66).
 */
export const backfillAccounts = async (ctx: AuthContext, userId: string) => {
  const keys = await ctx.adapter.findMany<NostrPubkey>({
    model: MODEL,
    where: [{ field: "userId", value: userId }],
  });
  if (keys.length === 0) return;
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  for (const { publicKey } of keys) {
    if (
      accounts.some(
        (account) =>
          account.providerId === PROVIDER_ID && account.accountId === publicKey,
      )
    ) {
      continue;
    }
    await ctx.internalAdapter.createAccount(nostrAccount(publicKey, userId));
  }
};

const httpsUrl = z.url({ protocol: /^https$/ });

const defaultProfileMapping = ({ metadata }: NostrProfile): NostrMappedUser => {
  const name = [metadata.display_name, metadata.name]
    .map((value) => value?.trim())
    .find(Boolean);
  const image = httpsUrl.safeParse(metadata.picture);
  return {
    ...(name && { name }),
    ...(image.success && { image: image.data }),
  };
};

/** Best effort, like the rest of relay access: any failure maps to no fields. */
const userInfoFromProfile = async (
  ctx: GenericEndpointContext,
  opts: NostrOptions | undefined,
  pubkey: string,
  action: "create" | "update",
): Promise<
  ({ name?: string; image?: string } & Record<string, unknown>) | null
> => {
  if (!opts?.relays) return null;
  try {
    const profile = await fetchProfile(pubkey, {
      relays: opts.relays,
      timeoutMs: opts.relayTimeoutMs,
    });
    if (!profile) return null;
    const {
      id: _id,
      email: _email,
      emailVerified: _emailVerified,
      name,
      image,
      ...extra
    } = {
      ...defaultProfileMapping(profile),
      ...(await opts.mapProfileToUser?.(profile)),
    };
    return {
      name,
      image,
      ...parseAdditionalUserInputFromProviderProfile(
        ctx.context.options,
        extra,
        action,
      ),
    };
  } catch (error) {
    ctx.context.logger.warn(
      "Could not fill user info from Nostr profile",
      error,
    );
    return null;
  }
};

/**
 * Runs a storage call and turns a thrown error into a generic 500. The detail
 * goes to the server log only, never into the response body. An `APIError`
 * from a hook (admin's `BANNED_USER`) is a deliberate answer and passes through.
 */
const guardStorage = async <T>(
  ctx: {
    context: {
      logger: { error: (message: string, ...args: unknown[]) => void };
    };
  },
  error: RawError,
  run: () => Promise<T>,
): Promise<T> => {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof APIError) throw cause;
    ctx.context.logger.error(error.message, cause);
    throw APIError.from("INTERNAL_SERVER_ERROR", error);
  }
};

/**
 * Creates the user and its pubkey row in one transaction, so neither exists
 * without the other. A concurrent first login for the same pubkey makes one
 * of the two inserts fail on a unique index; the loser rolls back and signs
 * in as the user the winner created.
 */
const signUp = async (
  ctx: GenericEndpointContext,
  opts: NostrOptions | undefined,
  pubkey: string,
): Promise<{ user: User; nostrPubkey: NostrPubkey }> => {
  const npub = nip19.npubEncode(pubkey);
  const email =
    (await opts?.generateEmail?.(npub, pubkey)) ??
    createPlaceholderEmail({ identifier: npub, namespace: "nostr" });
  // Fetched before the transaction, so the relay wait never holds it open.
  const userInfo = await userInfoFromProfile(ctx, opts, pubkey, "create");

  try {
    return await runWithTransaction(ctx.context.adapter, async () => {
      const user = await guardStorage(
        ctx,
        BASE_ERROR_CODES.FAILED_TO_CREATE_USER,
        () =>
          ctx.context.internalAdapter.createUser(
            { ...userInfo, name: userInfo?.name || npub, email },
            { method: "nostr" },
          ),
      );
      if (!user) {
        throw APIError.from(
          "INTERNAL_SERVER_ERROR",
          BASE_ERROR_CODES.FAILED_TO_CREATE_USER,
        );
      }

      const nostrPubkey = await guardStorage(
        ctx,
        NOSTR_ERROR_CODES.NOSTR_FAILED_TO_CREATE_PUBKEY,
        () => createPubkey(ctx, { publicKey: pubkey, userId: user.id }),
      );
      if (!nostrPubkey) {
        throw APIError.from(
          "INTERNAL_SERVER_ERROR",
          NOSTR_ERROR_CODES.NOSTR_FAILED_TO_CREATE_PUBKEY,
        );
      }
      return { user, nostrPubkey };
    });
  } catch (error) {
    const nostrPubkey = await findPubkeyRow(ctx, pubkey);
    const user =
      nostrPubkey &&
      (await ctx.context.internalAdapter.findUserById(nostrPubkey.userId));
    if (!nostrPubkey || !user) throw error;
    return { user, nostrPubkey };
  }
};

const nonceField = z.string().min(1, "nonce is required").meta({
  description:
    "The nonce from /nostr/nonce, also signed into the token's payload.",
});

const keyName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .meta({ description: "A label for the key, such as the device it is on." });

const keyId = z
  .string()
  .min(1)
  .meta({ description: "The key's id, from /nostr/list-pubkeys." });

const dateTime = { type: "string", format: "date-time" } as const;

const keyProperties = {
  id: { type: "string" },
  publicKey: { type: "string" },
  name: { type: "string", nullable: true },
  createdAt: dateTime,
  lastUsedAt: { ...dateTime, nullable: true },
} as const;

const jsonResponse = (description: string, schema: object) => ({
  description,
  content: { "application/json": { schema } },
});

const pubkeyResponse = (description: string) =>
  jsonResponse(description, {
    type: "object",
    required: ["pubkey"],
    properties: {
      pubkey: {
        type: "object",
        required: ["id", "publicKey", "userId", "createdAt"],
        properties: { ...keyProperties, userId: { type: "string" } },
      },
    },
  });

export const getNostrNonce = (opts?: NostrOptions) =>
  createAuthEndpoint(
    NOSTR_PATHS.nonce,
    {
      method: "POST",
      body: z.object({
        publicKey: z
          .string()
          .regex(PUBKEY_REGEX, "publicKey must be 64 hex chars")
          .meta({ description: "The signer's public key, 64 hex characters." }),
      }),
      metadata: {
        openapi: {
          operationId: "getNostrNonce",
          description: "Issue a one-time nonce bound to a Nostr public key.",
          responses: {
            200: jsonResponse("Nonce issued.", {
              type: "object",
              required: ["nonce"],
              properties: { nonce: { type: "string" } },
            }),
          },
        },
      },
    },
    async (ctx) => {
      const { publicKey } = ctx.body;
      const ttlMs = opts?.nonceTtlMs ?? DEFAULT_NONCE_TTL;
      const nonce = (await opts?.getNonce?.()) ?? createDefaultNonce();
      if (!NONCE_REGEX.test(nonce)) {
        throw new BetterAuthError(
          "getNonce() must return 8-249 characters from [A-Za-z0-9_-]",
        );
      }

      await ctx.context.internalAdapter.createVerificationValue({
        identifier: verificationKey(nonce),
        value: publicKey.toLowerCase(),
        expiresAt: new Date(Date.now() + ttlMs),
      });

      return ctx.json({ nonce }, { status: 200 });
    },
  );

const signInOptions = (operationId: string, description: string) => ({
  method: "POST" as const,
  body: z.object({ nonce: nonceField }),
  metadata: {
    openapi: {
      operationId,
      description,
      responses: {
        200: jsonResponse("Session created.", {
          type: "object",
          required: ["session", "user"],
          properties: {
            session: { $ref: "#/components/schemas/Session" },
            user: { $ref: "#/components/schemas/User" },
          },
        }),
        400: { description: "Bad request." },
        401: { description: "Unauthorized." },
      },
    },
  },
});

const signIn = async (
  ctx: GenericEndpointContext & { body: { nonce: string } },
  opts: NostrOptions | undefined,
  legacyPath?: typeof NOSTR_PATHS.legacyLogin,
) => {
  const pubkey = await verifyNip98Request(ctx, NOSTR_PATHS.login, legacyPath);

  let nostrPubkey = await findPubkeyRow(ctx, pubkey);

  let user: User | null = null;

  if (!nostrPubkey) {
    if (opts?.disableSignUp || opts?.disableImplicitSignUp) {
      throw APIError.from(
        "UNAUTHORIZED",
        NOSTR_ERROR_CODES.NOSTR_PUBKEY_NOT_REGISTERED,
      );
    }

    ({ user, nostrPubkey } = await signUp(ctx, opts, pubkey));
  } else {
    user = await ctx.context.internalAdapter.findUserById(nostrPubkey.userId);
    if (!user) {
      throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.USER_NOT_FOUND);
    }

    if (opts?.overrideUserInfoOnSignIn) {
      const userInfo = await userInfoFromProfile(ctx, opts, pubkey, "update");
      if (userInfo) {
        user =
          (await ctx.context.internalAdapter.updateUser(user.id, userInfo)) ??
          user;
      }
    }
  }

  const userId = nostrPubkey.userId;
  const session = await guardStorage(
    ctx,
    BASE_ERROR_CODES.FAILED_TO_CREATE_SESSION,
    () => ctx.context.internalAdapter.createSession(userId),
  );
  // A null session can be a deliberate before-hook denial, so it stays a
  // vague 401 rather than becoming a 500.
  if (!session) {
    throw APIError.from(
      "UNAUTHORIZED",
      BASE_ERROR_CODES.FAILED_TO_CREATE_SESSION,
    );
  }

  await touchPubkey(ctx, nostrPubkey.id);
  await setSessionCookie(ctx, { session, user });
  return ctx.json(
    {
      session: parseSessionOutput(ctx.context.options, session),
      user: parseUserOutput(ctx.context.options, user),
    },
    { status: 200 },
  );
};

export const signInNostr = (opts?: NostrOptions) =>
  createAuthEndpoint(
    NOSTR_PATHS.login,
    signInOptions("signInNostr", "Sign in with a NIP-98 signed HTTP token."),
    (ctx) => signIn(ctx, opts),
  );

/**
 * @deprecated TODO(1.0): remove (#34). Accepts tokens signed for either path
 * while clients move to `/sign-in/nostr`.
 */
export const loginNostr = (opts?: NostrOptions) => {
  let warned = false;
  return createAuthEndpoint(
    NOSTR_PATHS.legacyLogin,
    signInOptions(
      "loginNostr",
      "Deprecated alias of /sign-in/nostr, removed in 1.0.",
    ),
    (ctx) => {
      if (!warned) {
        warned = true;
        ctx.context.logger.warn(
          "[better-auth-nostr] /nostr/login is deprecated and is removed in 1.0; sign in through /sign-in/nostr (better-auth-nostr's client does since 0.9).",
        );
      }
      return signIn(ctx, opts, NOSTR_PATHS.legacyLogin);
    },
  );
};

export const addPubkey = (_opts?: NostrOptions) =>
  createAuthEndpoint(
    NOSTR_PATHS.addPubkey,
    {
      method: "POST",
      use: [sensitiveSessionMiddleware, freshSessionMiddleware],
      body: z.object({ nonce: nonceField, name: keyName.optional() }),
      metadata: {
        openapi: {
          operationId: "addPubkey",
          description:
            "Attach an additional Nostr pubkey to the authenticated user. " +
            "Requires a fresh session and a fresh NIP-98 token in the " +
            "Authorization header.",
          responses: {
            200: pubkeyResponse("Pubkey linked."),
            400: { description: "Bad request." },
            401: { description: "Unauthorized." },
            403: { description: "The session is not fresh." },
            409: { description: "Pubkey already linked to another user." },
          },
        },
      },
    },
    async (ctx) => {
      const { session } = ctx.context;
      const signer = await verifyNip98Request(ctx, NOSTR_PATHS.addPubkey);

      const linked = (pubkey: NostrPubkey) => {
        if (pubkey.userId !== session.user.id) {
          throw APIError.from(
            "CONFLICT",
            NOSTR_ERROR_CODES.NOSTR_PUBKEY_LINKED_TO_OTHER_USER,
          );
        }
        return ctx.json({ pubkey }, { status: 200 });
      };

      const existing = await findPubkeyRow(ctx, signer);
      if (existing) return linked(existing);

      const pubkey = await guardStorage(
        ctx,
        NOSTR_ERROR_CODES.NOSTR_FAILED_TO_CREATE_PUBKEY,
        async () => {
          try {
            return await runWithTransaction(ctx.context.adapter, () =>
              createPubkey(ctx, {
                publicKey: signer,
                userId: session.user.id,
                name: ctx.body.name,
              }),
            );
          } catch (error) {
            // A concurrent add of the same pubkey fails here on the unique
            // index; the loser answers as if it had come second.
            const winner = await findPubkeyRow(ctx, signer);
            if (winner) return winner;
            throw error;
          }
        },
      );
      if (!pubkey) {
        throw APIError.from(
          "INTERNAL_SERVER_ERROR",
          NOSTR_ERROR_CODES.NOSTR_FAILED_TO_CREATE_PUBKEY,
        );
      }
      return linked(pubkey);
    },
  );

/** The caller's own pubkey row; another user's looks the same as a missing one. */
const findOwnPubkey = async (
  ctx: GenericEndpointContext & { context: { session: { user: User } } },
  id: string,
) => {
  const row = await ctx.context.adapter.findOne<NostrPubkey>({
    model: MODEL,
    where: [
      { field: "id", value: id },
      { field: "userId", value: ctx.context.session.user.id },
    ],
  });
  if (!row) {
    throw APIError.from("NOT_FOUND", NOSTR_ERROR_CODES.NOSTR_PUBKEY_NOT_FOUND);
  }
  return row;
};

export const listPubkeys = (_opts?: NostrOptions) =>
  createAuthEndpoint(
    NOSTR_PATHS.listPubkeys,
    {
      method: "GET",
      use: [sessionMiddleware],
      metadata: {
        openapi: {
          operationId: "listPubkeys",
          description: "List the Nostr pubkeys linked to the session user.",
          responses: {
            200: jsonResponse("The user's pubkeys.", {
              type: "array",
              items: {
                type: "object",
                required: ["id", "publicKey", "npub", "createdAt"],
                properties: { ...keyProperties, npub: { type: "string" } },
              },
            }),
          },
        },
      },
    },
    async (ctx) => {
      const rows = await ctx.context.adapter.findMany<NostrPubkey>({
        model: MODEL,
        where: [{ field: "userId", value: ctx.context.session.user.id }],
      });
      return ctx.json(
        rows.map(
          (row): NostrPubkeyListItem => ({
            id: row.id,
            publicKey: row.publicKey,
            npub: nip19.npubEncode(row.publicKey),
            name: row.name ?? null,
            createdAt: row.createdAt,
            lastUsedAt: row.lastUsedAt ?? null,
          }),
        ),
      );
    },
  );

export const updatePubkey = (_opts?: NostrOptions) =>
  createAuthEndpoint(
    NOSTR_PATHS.updatePubkey,
    {
      method: "POST",
      use: [sessionMiddleware],
      body: z.object({ id: keyId, name: keyName }),
      metadata: {
        openapi: {
          operationId: "updatePubkey",
          description: "Rename one of the session user's Nostr pubkeys.",
          responses: {
            200: pubkeyResponse("Pubkey renamed."),
            404: { description: "No such pubkey for this user." },
          },
        },
      },
    },
    async (ctx) => {
      const row = await findOwnPubkey(ctx, ctx.body.id);
      const pubkey = await ctx.context.adapter.update<NostrPubkey>({
        model: MODEL,
        where: [{ field: "id", value: row.id }],
        update: { name: ctx.body.name },
      });
      return ctx.json({ pubkey: pubkey ?? { ...row, name: ctx.body.name } });
    },
  );

export const removePubkey = (_opts?: NostrOptions) =>
  createAuthEndpoint(
    NOSTR_PATHS.removePubkey,
    {
      method: "POST",
      use: [freshSessionMiddleware],
      body: z.object({ id: keyId }),
      metadata: {
        openapi: {
          operationId: "removePubkey",
          description:
            "Unlink one of the session user's Nostr pubkeys. Refused for " +
            "the user's last way to sign in unless " +
            "account.accountLinking.allowUnlinkingAll is set.",
          responses: {
            200: jsonResponse("Pubkey removed.", {
              type: "object",
              required: ["status"],
              properties: { status: { type: "boolean" } },
            }),
            400: { description: "It is the user's last way to sign in." },
            403: { description: "The session is not fresh." },
            404: { description: "No such pubkey for this user." },
          },
        },
      },
    },
    async (ctx) => {
      const row = await findOwnPubkey(ctx, ctx.body.id);
      const isThisKey = (account: { providerId: string; accountId: string }) =>
        account.providerId === PROVIDER_ID &&
        account.accountId === row.publicKey;

      await backfillAccounts(ctx.context, row.userId);
      const accounts = await ctx.context.internalAdapter.findAccounts(
        row.userId,
      );
      if (
        !accounts.some((account) => !isThisKey(account)) &&
        !ctx.context.options.account?.accountLinking?.allowUnlinkingAll
      ) {
        throw APIError.from(
          "BAD_REQUEST",
          NOSTR_ERROR_CODES.NOSTR_CANNOT_REMOVE_LAST_PUBKEY,
        );
      }

      await runWithTransaction(ctx.context.adapter, async () => {
        const adapter = await getCurrentAdapter(ctx.context.adapter);
        await adapter.delete({
          model: MODEL,
          where: [{ field: "id", value: row.id }],
        });
        for (const account of accounts.filter(isThisKey)) {
          await ctx.context.internalAdapter.deleteAccount(account.id);
        }
      });
      return ctx.json({ status: true });
    },
  );
