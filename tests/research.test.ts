import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  runResearch,
  FixtureSourceClient,
  parseArxivFeed,
  splitSentences,
  extractFacts,
  indexSource,
  contentTokens
} from '../studio/research';

const FIXTURE_DIR = path.join('tests', 'fixtures', 'sources');
const client = () => new FixtureSourceClient(FIXTURE_DIR);

test('runResearch produces a schema-valid report from fixture sources', async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'en',
    client: client(),
    now: () => '2026-12-14T00:00:00.000Z'
  });

  assert.equal(report.schemaVersion, 1);
  assert.equal(report.topic, 'Black hole');
  assert.equal(report.language, 'en');
  assert.ok(report.sources.length >= 3, 'primary + secondary + arxiv sources expected');
  assert.ok(report.facts.length >= 5, `expected several facts, got ${report.facts.length}`);
  assert.ok(report.overview.length > 20);
  assert.ok(report.warnings.length === 0 || report.warnings.every((w) => typeof w === 'string'));
  // Ids unique
  const ids = new Set(report.facts.map((f) => f.id));
  assert.equal(ids.size, report.facts.length);
});

test('confidence: corroborated facts verified, single-source and hedged uncertain', async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'en',
    client: client(),
    now: () => '2026-12-14T00:00:00.000Z'
  });

  const byText = (needle: string) => report.facts.find((f) => f.text.includes(needle));

  // Appears in primary + Sagittarius A* + arXiv => verified, >=2 source ids.
  const corroborated = byText('first image of a black hole in the galaxy Messier 87');
  assert.ok(corroborated, 'corroborated fact must be extracted');
  assert.equal(corroborated.confidence, 'verified');
  assert.ok(corroborated.sourceIds.length >= 2);

  // Single-source claim (Cygnus X-1 only appears on the primary page).
  const single = byText('Cygnus X-1');
  assert.ok(single, 'single-source fact must be extracted');
  assert.equal(single.confidence, 'uncertain');
  assert.equal(single.sourceIds.length, 1);

  // Hedged claim stays uncertain even when corroborated.
  const hedged = byText('may evaporate');
  assert.ok(hedged, 'hedged fact must be extracted');
  assert.equal(hedged.confidence, 'uncertain');
});

test('fact categories are classified (date / number / scientific)', async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'en',
    client: client(),
    now: () => '2026-12-14T00:00:00.000Z'
  });
  const categories = new Set(report.facts.map((f) => f.category));
  assert.ok(categories.has('date'), 'expected a date fact (1971/2019/1974)');
  assert.ok(categories.has('number'), 'expected a number fact (100 million)');
  assert.ok(categories.has('scientific'), 'expected a scientific fact');
});

test('boilerplate sentences (See also / References) are skipped', async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'en',
    client: client(),
    now: () => '2026-12-14T00:00:00.000Z'
  });
  for (const fact of report.facts) {
    assert.ok(!/^(see also|references)/i.test(fact.text), `boilerplate leaked: ${fact.text}`);
  }
});

test('hinglish with no Hindi results falls back to English with a warning', async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'hinglish',
    client: client(),
    now: () => '2026-12-14T00:00:00.000Z'
  });
  assert.equal(report.requestedLanguage, 'hinglish');
  assert.equal(report.language, 'en');
  assert.ok(
    report.warnings.some((w) => w.includes('falling back to English')),
    `expected fallback warning, got: ${JSON.stringify(report.warnings)}`
  );
});

test('runResearch fails clearly when a topic has no sources', async () => {
  await assert.rejects(
    runResearch({
      topic: 'nonexistent topic xyz123',
      requestedLanguage: 'en',
      client: client()
    }),
    /no Wikipedia results/
  );
});

test('runResearch fails when no facts can be extracted', async () => {
  const emptyClient = {
    searchPages: async () => [{title: 'Empty page', pageid: 1}],
    fetchExtract: async () => ({
      title: 'Empty page',
      url: 'https://example.org/x',
      extract: 'Too short.',
      lede: 'Too short.'
    }),
    searchArxiv: async () => []
  };
  await assert.rejects(
    runResearch({topic: 'anything', requestedLanguage: 'en', client: emptyClient}),
    /extracted 0 facts/
  );
});

test('arXiv Atom feed parser extracts entries', () => {
  const xml = `
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <id>http://arxiv.org/abs/1v1</id>
        <title>  A  Study </title>
        <summary> Some   summary text. </summary>
        <published>2024-01-01T00:00:00Z</published>
      </entry>
      <entry>
        <id>http://arxiv.org/abs/2v1</id>
        <title>Second</title>
        <summary>More text</summary>
        <published>2024-02-01T00:00:00Z</published>
      </entry>
    </feed>`;
  const entries = parseArxivFeed(xml);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, 'A Study');
  assert.equal(entries[0].summary, 'Some summary text.');
  assert.equal(entries[1].id, 'http://arxiv.org/abs/2v1');
});

test('sentence splitting respects length bounds', () => {
  const text =
    'A perfectly valid sentence about spacetime that is long enough to pass the filter. ' +
    'Tiny. ' +
    'Another perfectly valid sentence about gravity and light escaping from black holes.';
  const sentences = splitSentences(text);
  assert.equal(sentences.length, 2, 'the tiny sentence must be dropped');
  assert.ok(sentences[0].includes('spacetime'));
});

test('corroboration requires half of the content words in a second source', () => {
  const sentence =
    'The Event Horizon Telescope released the first image of a black hole in the galaxy Messier 87.';

  // Only the primary source knows this sentence => single source => uncertain.
  const solo = new Map<string, Set<string>>();
  indexSource('s1', sentence, solo);
  const soloResult = extractFacts(sentence, {primarySourceId: 's1', sourceTokens: solo});
  assert.equal(soloResult.facts.length, 1);
  assert.equal(soloResult.facts[0].confidence, 'uncertain');
  assert.deepEqual(soloResult.facts[0].sourceIds, ['s1']);

  // A second source carrying the same claim => verified with 2 source ids.
  const shared = new Map<string, Set<string>>();
  indexSource('s1', sentence, shared);
  indexSource('s2', `${sentence} Extra corroboration context.`, shared);
  const sharedResult = extractFacts(sentence, {primarySourceId: 's1', sourceTokens: shared});
  assert.equal(sharedResult.facts[0].confidence, 'verified');
  assert.deepEqual(sharedResult.facts[0].sourceIds, ['s1', 's2']);

  // Unrelated second source must NOT corroborate.
  const unrelated = new Map<string, Set<string>>();
  indexSource('s1', sentence, unrelated);
  indexSource('s2', 'Completely unrelated text about cooking pasta recipes today.', unrelated);
  assert.ok(contentTokens(sentence).size > 0);
  const unrelatedResult = extractFacts(sentence, {primarySourceId: 's1', sourceTokens: unrelated});
  assert.equal(unrelatedResult.facts[0].confidence, 'uncertain');
});

test('sentence splitting handles Devanagari (Hindi) text with danda boundaries', () => {
  const hindi =
    'काला छेद एक ऐसा क्षेत्र है जहाँ गुरुत्वाकर्षण इतना अधिक होता है कि प्रकाश भी बाहर नहीं निकल सकता। ' +
    'वैज्ञानिकों के अनुसार यह तारों के ढहने से बनता है और इसकी घटनालय को क्षितिज कहा जाता है। ' +
    'इस पर अनेक शोध चल रहे हैं और भविष्य में और अधिक जानकारी मिलने की उम्मीद है।';
  const sentences = splitSentences(hindi);
  assert.equal(sentences.length, 3, `expected 3 Hindi sentences, got ${sentences.length}: ${JSON.stringify(sentences)}`);
  assert.ok(sentences[0].includes('काला छेद'));
});

test('sentence splitting strips citation markers and handles danda without spaces', () => {
  const hindi =
    'काला छेद एक अत्यंत घना क्षेत्र है जहाँ प्रकाश भी बाहर नहीं निकल सकता।[संदर्भ 1] ' +
    'इसका निर्माण तारों के ढहने से होता है और इसकी सीमा को घटनालय कहा जाता है।' +
    'शोधकर्ता इसके बारे में लगातार नए तथ्य खोज रहे हैं और भविष्य में और अधिक जानकारी मिलने की उम्मीद है।';
  const sentences = splitSentences(hindi);
  assert.equal(sentences.length, 3, `expected 3 sentences, got ${sentences.length}: ${JSON.stringify(sentences)}`);
  assert.ok(!sentences.some((s) => s.includes('संदर्भ')), 'citation markers must be stripped');
});

test('sentence splitting handles pipe-separated Wikipedia prose', () => {
  const text =
    'विशालकाय ब्लैक होल (Supermassive black hole), ब्लैक होल का सबसे बड़ा प्रकार है | ' +
    'यह हजारों करोड़ों सौर द्रव्यमान के क्रम का ब्लैक होल माना जाता है | ' +
    'अधिकांश आकाशगंगाएँ अपने केन्द्रों पर एक विशालकाय ब्लैक होल रखती हैं ऐसा माना जाता है।';
  const sentences = splitSentences(text);
  assert.equal(sentences.length, 3, `expected 3, got ${sentences.length}: ${JSON.stringify(sentences)}`);
});

test('Hindi sentences survive normalization and become facts (regression)', () => {
  // Exact extract captured from the live Hindi Wikipedia run.
  const hindiExtract =
    'विशालकाय ब्लैक होल (Supermassive black hole (SMBH)), ब्लैक होल का सबसे बड़ा प्रकार है | ' +
    'यह हजारों सैकड़ों अरबों सौर द्रव्यमान के क्रम का ब्लैक होल है | ' +
    'अधिकांश - या संभवतः सभी - आकाशगंगाएँ अपने केन्द्रों पर एक विशालकाय ब्लैक होल रखती है ऐसा अनुमान लगाया गया है। ' +
    'हमारी आकाशगंगा के मामले में यह ब्लैक होल धनु A*En की स्थिति के अनुरूप माना गया है।';
  const sourceTokens = new Map<string, Set<string>>();
  indexSource('wiki-1', hindiExtract, sourceTokens);
  const {facts, skipped} = extractFacts(hindiExtract, {
    primarySourceId: 'wiki-1',
    sourceTokens
  });
  assert.ok(
    facts.length >= 3,
    `expected >=3 Hindi facts, got ${facts.length}; skipped=${JSON.stringify(skipped)}`
  );
  // Normalization must keep Devanagari words intact.
  const withDevanagari = facts.find((f) => /आकाशगंगा/.test(f.text));
  assert.ok(withDevanagari, 'the galaxy sentence must be extracted as a fact');
});
