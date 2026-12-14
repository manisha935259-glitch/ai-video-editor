import {z} from 'zod';

export const MEDIA_MANIFEST_VERSION = 1 as const;

export const mediaSourceIdSchema = z.enum(['wikimedia', 'nasa', 'internet-archive', 'pexels']);
export type MediaSourceId = z.infer<typeof mediaSourceIdSchema>;

export const licenseSchema = z.object({
  name: z.string().min(1),
  url: z.string().default(''),
  attributionRequired: z.boolean().default(true)
});
export type License = z.infer<typeof licenseSchema>;

export const assetCandidateSchema = z.object({
  id: z.string().min(1),
  source: mediaSourceIdSchema,
  /** Page the asset came from (for attribution/traceability). */
  sourceUrl: z.string().url(),
  downloadUrl: z.string().url(),
  title: z.string().min(1),
  description: z.string().default(''),
  tags: z.array(z.string()).default([]),
  mediaType: z.enum(['video', 'image']),
  mime: z.string().default(''),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSeconds: z.number().positive().optional(),
  license: licenseSchema,
  author: z.string().default('Unknown'),
  /** Search query that surfaced this candidate. */
  matchedQuery: z.string().default('')
});
export type AssetCandidate = z.infer<typeof assetCandidateSchema>;

export const assetRecordSchema = assetCandidateSchema.extend({
  sceneId: z.string().min(1),
  localPath: z.string().min(1),
  bytes: z.number().int().positive(),
  downloadedAt: z.string().min(1),
  relevanceScore: z.number(),
  /** e.g. 'png', 'mp4' */
  extension: z.string().min(1)
});
export type AssetRecord = z.infer<typeof assetRecordSchema>;

export const rejectedCandidateSchema = z.object({
  id: z.string(),
  title: z.string(),
  score: z.number(),
  reason: z.string()
});
export type RejectedCandidate = z.infer<typeof rejectedCandidateSchema>;

export const sceneMediaResultSchema = z.object({
  sceneId: z.string().min(1),
  queries: z.array(z.string()),
  assets: z.array(assetRecordSchema),
  rejected: z.array(rejectedCandidateSchema).default([]),
  warnings: z.array(z.string()).default([])
});
export type SceneMediaResult = z.infer<typeof sceneMediaResultSchema>;

export const mediaManifestSchema = z.object({
  schemaVersion: z.literal(MEDIA_MANIFEST_VERSION),
  projectId: z.string().min(1),
  generatedAt: z.string().min(1),
  scenes: z.array(sceneMediaResultSchema),
  warnings: z.array(z.string()).default([])
});
export type MediaManifest = z.infer<typeof mediaManifestSchema>;

/** Licenses we refuse to use (denylist) — checked against license name/url. */
const DENY_PATTERNS = [/non-?free/i, /fair use/i, /all rights reserved/i, /copyrighted?/i];

export const isLicenseAllowed = (license: {name: string; url?: string}): boolean => {
  const text = `${license.name} ${license.url ?? ''}`;
  if (DENY_PATTERNS.some((p) => p.test(text))) {
    return false;
  }
  // Must declare some license/usage statement.
  return license.name.trim().length > 0;
};
