import {z} from 'zod';

export const SCRIPT_SCHEMA_VERSION = 1 as const;

export const scriptLanguageSchema = z.enum(['en', 'hinglish']);
export type ScriptLanguage = z.infer<typeof scriptLanguageSchema>;

export const sectionTypeSchema = z.enum(['hook', 'intro', 'body', 'outro']);
export type SectionType = z.infer<typeof sectionTypeSchema>;

export const scriptSectionSchema = z.object({
  id: z.string().min(1),
  type: sectionTypeSchema,
  /** Narration text spoken over this section. */
  narration: z.string().min(1),
  /** Optional spoken explanation line (claim-free, template-generated). */
  explanation: z.string().default(''),
  /** Transition phrase leading INTO this section. */
  transitionIn: z.string().default(''),
  /** Research fact ids referenced by this section (bodies always cite >=1). */
  factIds: z.array(z.string()).default([])
});
export type ScriptSection = z.infer<typeof scriptSectionSchema>;

export const factCoverageSchema = z.object({
  verifiedUsed: z.number().int().nonnegative(),
  verifiedTotal: z.number().int().nonnegative(),
  usedFactIds: z.array(z.string()),
  unusedFactIds: z.array(z.string())
});
export type FactCoverage = z.infer<typeof factCoverageSchema>;

export const scriptDocumentSchema = z
  .object({
    schemaVersion: z.literal(SCRIPT_SCHEMA_VERSION),
    title: z.string().min(1),
    topic: z.string().min(1),
    language: scriptLanguageSchema,
    targetDurationSeconds: z.number().min(30).max(3600),
    wordsPerMinute: z.number().int().min(60).max(220).default(150),
    wordCount: z.number().int().nonnegative(),
    estimatedDurationSeconds: z.number().nonnegative(),
    sections: z.array(scriptSectionSchema).min(3),
    factCoverage: factCoverageSchema
  })
  .superRefine((doc, ctx) => {
    if (doc.sections[0]?.type !== 'hook') {
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sections'], message: 'first section must be the hook'});
    }
    if (doc.sections[doc.sections.length - 1]?.type !== 'outro') {
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sections'], message: 'last section must be the outro'});
    }
    if (!doc.sections.some((s) => s.type === 'intro')) {
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sections'], message: 'missing intro section'});
    }
    if (!doc.sections.some((s) => s.type === 'body')) {
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sections'], message: 'missing body sections'});
    }
  });
export type ScriptDocument = z.infer<typeof scriptDocumentSchema>;
export type ScriptDocumentInput = z.input<typeof scriptDocumentSchema>;
