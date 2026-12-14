import {z} from 'zod';

/** Schema version of the research report format. */
export const RESEARCH_SCHEMA_VERSION = 1 as const;

export const factCategorySchema = z.enum([
  'definition',
  'date',
  'number',
  'event',
  'scientific',
  'other'
]);
export type FactCategory = z.infer<typeof factCategorySchema>;

export const confidenceSchema = z.enum(['verified', 'uncertain']);
export type Confidence = z.infer<typeof confidenceSchema>;

export const researchSourceSchema = z.object({
  id: z.string().min(1),
  /** Human readable title, e.g. the Wikipedia page title. */
  title: z.string().min(1),
  url: z.string().url(),
  kind: z.enum(['wikipedia', 'arxiv']),
  /** ISO timestamp of when the source was fetched. */
  fetchedAt: z.string().min(1),
  /** Whether this source failed to fetch (kept for transparency). */
  ok: z.boolean().default(true)
});
export type ResearchSource = z.infer<typeof researchSourceSchema>;

export const factSchema = z.object({
  id: z.string().min(1),
  /** The fact sentence, kept verbatim from the source where possible. */
  text: z.string().min(1),
  category: factCategorySchema,
  confidence: confidenceSchema,
  /** Ids of sources that corroborate this fact (>=2 => verified). */
  sourceIds: z.array(z.string().min(1)).min(1),
  /** Short context snippet from the source extract. */
  context: z.string().default('')
});
export type Fact = z.infer<typeof factSchema>;

export const researchReportSchema = z.object({
  schemaVersion: z.literal(RESEARCH_SCHEMA_VERSION),
  topic: z.string().min(1),
  /** BCP-47-ish language tag used for research: 'en' or 'hi' (for hinglish). */
  language: z.enum(['en', 'hi']),
  requestedLanguage: z.enum(['en', 'hinglish']),
  generatedAt: z.string().min(1),
  sources: z.array(researchSourceSchema).min(1),
  facts: z.array(factSchema).min(1),
  /** One-paragraph overview built from the leading lede extract. */
  overview: z.string().min(1),
  /** Non-fatal issues (failed secondary source, fallback language, ...). */
  warnings: z.array(z.string()).default([])
});
export type ResearchReport = z.infer<typeof researchReportSchema>;
export type ResearchReportInput = z.input<typeof researchReportSchema>;
