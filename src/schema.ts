import type { BetterAuthPluginDBSchema } from "@better-auth/core/db";

/**
 * A fresh copy on every call: `mergeSchema` copies since Better Auth 1.7.19
 * but renamed in place before, and the plugin supports `^1.7.0`.
 */
export const nostrSchema = () =>
  ({
    nostrPubkey: {
      fields: {
        name: { type: "string", required: false },
        publicKey: {
          type: "string",
          required: true,
          unique: true,
          index: true,
        },
        userId: {
          type: "string",
          required: true,
          references: { model: "user", field: "id", onDelete: "cascade" },
          index: true,
        },
        createdAt: { type: "date", required: true },
        lastUsedAt: { type: "date", required: false },
        nip05: { type: "string", required: false },
        nip05VerifiedAt: { type: "date", required: false },
      },
    },
  }) satisfies BetterAuthPluginDBSchema;

export type NostrSchema = ReturnType<typeof nostrSchema>;
