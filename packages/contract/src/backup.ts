import { z } from "zod";
import { Sha256 } from "./schemas.js";

// D-751: `mandat backup` / `mandat restore` (packages/cli). A backup is a folder: manifest.json, the Postgres dump of the
// local database (db.dump + roles.sql without passwords), and home/ — a byte copy of MANDAT_HOME without the caches.
// Sealed keys stay sealed: the copy never opens them. Restore parses this manifest and checks every hash first.

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
/** A relative POSIX path inside the backup: no "..", no absolute or drive path, no backslash, no NUL. */
export const BackupPath = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.includes("\\") && !p.includes("\0"), "not a relative path")
  .refine((p) => p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== ".."), "a path segment leaves the backup");
export type BackupPath = z.infer<typeof BackupPath>;

export const BACKUP_FORMAT = "harnova-backup/1";
export const BACKUP_MANIFEST_FILE = "manifest.json";

export const BackupFile = z.object({ path: BackupPath, bytes: z.number().int().min(0), sha256: Hex64, mode: z.number().int().min(0).max(0o7777) }).strict();
export type BackupFile = z.infer<typeof BackupFile>;

export const BackupManifest = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    created_at: z.string().datetime(),
    db: z
      .object({ file: z.literal("db.dump"), roles_file: z.literal("roles.sql"), sha256: Hex64, roles_sha256: Hex64, bytes: z.number().int().min(0), image: z.string().min(1).max(200) })
      .strict()
      .nullable(),
    home: z.object({ files: z.array(BackupFile).max(1_000_000), skipped: z.array(z.string().max(200)).max(100) }).strict(),
    /** the file ledger as copied: a whole-line prefix of the chain */
    ledger: z.object({ lines: z.number().int().min(0), last_hash: Sha256.nullable() }).strict(),
  })
  .strict();
export type BackupManifest = z.infer<typeof BackupManifest>;
