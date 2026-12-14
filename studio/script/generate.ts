/**
 * Deterministic documentary script generator.
 *
 * Factual consistency rule: narration = claim-free template scaffolding +
 * fact sentences copied VERBATIM from the research report. Nothing factual is
 * ever invented. Language packs provide English and Hinglish scaffolding.
 */
import type {Fact, ResearchReport} from '../research/schema';
import {
  scriptDocumentSchema,
  type ScriptDocument,
  type ScriptLanguage,
  type ScriptSection
} from './schema';

export interface ScriptOptions {
  language: ScriptLanguage;
  /** Target duration in seconds (30..3600). */
  targetDurationSeconds: number;
  wordsPerMinute?: number;
  /** Optional override for the generated title. */
  title?: string;
}

interface LanguagePack {
  hook: (topic: string) => string;
  intro: (topic: string) => string;
  bodyConnectors: string[];
  explanations: Record<string, (topic: string) => string>;
  outro: (topic: string) => string;
  transitions: string[];
}

const EN_PACK: LanguagePack = {
  hook: (t) => `Everything you think you know about ${t} is about to be challenged. Stay with me until the end.`,
  intro: (t) => `In the next few minutes we break down ${t} — what is verified, what remains uncertain, and why it matters.`,
  bodyConnectors: [
    'Here is the first thing to understand:',
    'And this is where it gets interesting:',
    'Consider this carefully:',
    'The record also shows:',
    'One more piece of the puzzle:'
  ],
  explanations: {
    date: (t) => `That date marks a turning point in the ${t} story.`,
    number: () => `Put in perspective, that figure shows the scale we are dealing with.`,
    scientific: (t) => `Behind this fact sits the science that makes ${t} fascinating.`,
    event: (t) => `That moment changed how everyone looked at ${t}.`,
    definition: (t) => `Hold on to that definition — it unlocks the rest of the ${t} story.`,
    other: (t) => `Keep that detail in mind as the ${t} story unfolds.`
  },
  outro: (t) => `That is the story of ${t} — verified facts, open questions, and everything in between. If this video helped, like and subscribe for more.`,
  transitions: ['Meanwhile,', 'At the same time,', 'Beyond that,', 'Interestingly,']
};

const HINGLISH_PACK: LanguagePack = {
  hook: (t) => `${t} ke baare mein aap jo jaante hain, woh aadhi sachhai hai. Video ke end tak rahiye — sab kuch clear ho jayega.`,
  intro: (t) => `Aaiye, agle kuch minutes mein ${t} ko detail mein samajhte hain — kya verified hai, kya abhi bhi uncertain hai, aur yeh itna kyun important hai.`,
  bodyConnectors: [
    'Sabse pehle yeh baat jaan lijiye:',
    'Ab yahan cheezein dilchchhi ho jaati hain:',
    'Is baat ko dhyan se samjhiye:',
    'Record yeh bhi kehta hai:',
    'Puzzle ka agla hissa yeh hai:'
  ],
  explanations: {
    date: (t) => `Us date ne ${t} ki kahani ka rukh badal diya.`,
    number: () => `Yeh number dekh kar samajh aa jata hai ki scale kitna bada hai.`,
    scientific: (t) => `Is fact ke peeche woh science hai jo ${t} ko itna fascinating banati hai.`,
    event: (t) => `Us moment ne ${t} ko dekhne ka tareeka hi badal diya.`,
    definition: (t) => `Yeh definition yaad rakhiye — baaki ${t} story isi se khulti hai.`,
    other: (t) => `Yeh detail yaad rakhiye jab ${t} ki aage ki kahani samjhenge.`
  },
  outro: (t) => `Toh dosto, yeh thi ${t} ki kahani — verified facts, khule sawaal, aur beech ka sab kuch. Video pasand aaye toh like aur subscribe zaroor karein.`,
  transitions: ['Wahi doosri taraf,', 'Isi dauran,', 'Uske alawa,', 'Dilchchhi baat yeh hai ke']
};

const PACKS: Record<ScriptLanguage, LanguagePack> = {
  en: EN_PACK,
  hinglish: HINGLISH_PACK
};

const CATEGORY_PRIORITY: Record<string, number> = {
  date: 0,
  number: 1,
  scientific: 2,
  event: 3,
  definition: 4,
  other: 5
};

const countWords = (text: string): number =>
  text.split(/\s+/).filter(Boolean).length;

const titleCase = (s: string): string =>
  s.replace(/\b\w/g, (c) => c.toUpperCase());

/** Rank facts: verified first, then category priority, stable by id. */
export const rankFacts = (facts: Fact[]): Fact[] =>
  [...facts].sort((a, b) => {
    const conf = (a.confidence === 'verified' ? 0 : 1) - (b.confidence === 'verified' ? 0 : 1);
    if (conf !== 0) {
      return conf;
    }
    const cat = CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category];
    if (cat !== 0) {
      return cat;
    }
    return a.id.localeCompare(b.id);
  });

/**
 * Generate a structured documentary script from a research report.
 * Body sections embed fact sentences verbatim; all other sentences come from
 * claim-free templates.
 */
export const generateScript = (research: ResearchReport, options: ScriptOptions): ScriptDocument => {
  const pack = PACKS[options.language];
  const wpm = options.wordsPerMinute ?? 150;
  const wordBudget = Math.max(60, Math.round((options.targetDurationSeconds * wpm) / 60));

  const hookWords = countWords(pack.hook(research.topic));
  const introWords = countWords(pack.intro(research.topic));
  const outroWords = countWords(pack.outro(research.topic));
  const bodyBudget = Math.max(30, wordBudget - hookWords - introWords - outroWords);

  // Greedily select ranked facts until the body budget is consumed.
  const ranked = rankFacts(research.facts);
  const selected: Fact[] = [];
  let bodyWords = 0;
  let connectorIndex = 0;
  const sectionDrafts: Array<{fact: Fact; connector: string; explanation: string}> = [];

  for (const fact of ranked) {
    const connector = pack.bodyConnectors[connectorIndex % pack.bodyConnectors.length];
    const explanation = pack.explanations[fact.category](research.topic);
    const cost = countWords(connector) + countWords(fact.text);
    if (selected.length > 0 && bodyWords + cost > bodyBudget) {
      continue;
    }
    selected.push(fact);
    bodyWords += cost;
    sectionDrafts.push({fact, connector, explanation});
    connectorIndex += 1;
    if (bodyWords >= bodyBudget) {
      break;
    }
  }

  if (selected.length === 0) {
    throw new Error('Script generation failed: no facts available for the body');
  }

  const transition = pack.transitions;
  const sections: ScriptSection[] = [];

  sections.push({
    id: 'sec-hook',
    type: 'hook',
    narration: pack.hook(research.topic),
    explanation: '',
    transitionIn: '',
    // The hook is claim-free scaffolding — it cites no facts.
    factIds: []
  });

  sections.push({
    id: 'sec-intro',
    type: 'intro',
    narration: pack.intro(research.topic),
    explanation: '',
    transitionIn: transition[0],
    factIds: []
  });

  sectionDrafts.forEach((draft, i) => {
    sections.push({
      id: `sec-body-${String(i + 1).padStart(2, '0')}`,
      type: 'body',
      narration: `${draft.connector} ${draft.fact.text}`,
      explanation: draft.explanation,
      transitionIn: transition[(i + 1) % transition.length],
      factIds: [draft.fact.id]
    });
  });

  sections.push({
    id: 'sec-outro',
    type: 'outro',
    narration: pack.outro(research.topic),
    explanation: '',
    transitionIn: transition[transition.length - 1],
    factIds: []
  });

  const allNarration = sections.map((s) => `${s.narration} ${s.explanation}`).join(' ');
  const wordCount = countWords(allNarration);
  const verifiedTotal = research.facts.filter((f) => f.confidence === 'verified').length;
  const usedFactIds = [...new Set(sections.flatMap((s) => s.factIds))];

  return scriptDocumentSchema.parse({
    schemaVersion: 1,
    title: options.title ?? titleCase(research.topic),
    topic: research.topic,
    language: options.language,
    targetDurationSeconds: options.targetDurationSeconds,
    wordsPerMinute: wpm,
    wordCount,
    estimatedDurationSeconds: Math.round((wordCount / wpm) * 60),
    sections,
    factCoverage: {
      verifiedUsed: research.facts.filter(
        (f) => f.confidence === 'verified' && usedFactIds.includes(f.id)
      ).length,
      verifiedTotal,
      usedFactIds,
      unusedFactIds: research.facts.filter((f) => !usedFactIds.includes(f.id)).map((f) => f.id)
    }
  } satisfies Parameters<typeof scriptDocumentSchema.parse>[0]);
};
