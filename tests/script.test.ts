import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {runResearch, FixtureSourceClient} from '../studio/research';
import {generateScript, rankFacts} from '../studio/script';

const research = async (language: 'en' | 'hinglish' = 'en') =>
  runResearch({
    topic: 'Black hole',
    requestedLanguage: language,
    client: new FixtureSourceClient(path.join('tests', 'fixtures', 'sources')),
    now: () => '2026-12-14T00:00:00.000Z'
  });

test('script structure: hook first, outro last, intro + bodies present', async () => {
  const doc = generateScript(await research(), {
    language: 'en',
    targetDurationSeconds: 360
  });
  const types = doc.sections.map((s) => s.type);
  assert.equal(types[0], 'hook');
  assert.equal(types[types.length - 1], 'outro');
  assert.ok(types.includes('intro'));
  assert.ok(types.filter((t) => t === 'body').length >= 1);
  // Every section has narration and a unique id.
  const ids = new Set(doc.sections.map((s) => s.id));
  assert.equal(ids.size, doc.sections.length);
  for (const section of doc.sections) {
    assert.ok(section.narration.length > 10, `empty narration in ${section.id}`);
  }
});

test('narration embeds research facts verbatim (factual consistency)', async () => {
  const report = await research();
  const doc = generateScript(report, {language: 'en', targetDurationSeconds: 600});

  const factTexts = new Map(report.facts.map((f) => [f.id, f.text]));
  let embedded = 0;
  for (const section of doc.sections) {
    for (const fid of section.factIds) {
      const factText = factTexts.get(fid);
      assert.ok(factText, `unknown fact id ${fid}`);
      assert.ok(
        section.narration.includes(factText),
        `fact ${fid} must appear verbatim in section ${section.id}`
      );
      embedded++;
    }
  }
  assert.ok(embedded >= 1, 'at least one fact must be embedded');

  // Every cited fact exists in the research report (covered above via map lookups).
  for (const fid of doc.factCoverage.usedFactIds) {
    assert.ok(factTexts.has(fid), `coverage references unknown fact ${fid}`);
  }
});

test('duration budget: word count roughly matches the target duration', async () => {
  const report = await research();
  const doc = generateScript(report, {language: 'en', targetDurationSeconds: 300});
  // Estimated duration should be within [40%, 140%] of target for fixture data.
  const ratio = doc.estimatedDurationSeconds / doc.targetDurationSeconds;
  assert.ok(ratio >= 0.4 && ratio <= 1.4, `duration ratio ${ratio.toFixed(2)} out of range`);
  assert.ok(doc.wordCount > 30, 'script must not be a stub');
  assert.equal(doc.wordsPerMinute, 150);
});

test('verified facts are preferred over uncertain ones', async () => {
  const report = await research();
  const doc = generateScript(report, {language: 'en', targetDurationSeconds: 300});
  const verifiedIds = new Set(
    report.facts.filter((f) => f.confidence === 'verified').map((f) => f.id)
  );
  const used = doc.factCoverage.usedFactIds;
  // All verified facts should be used when the budget allows.
  for (const id of verifiedIds) {
    assert.ok(used.includes(id), `verified fact ${id} should be used in the script`);
  }
  assert.equal(doc.factCoverage.verifiedUsed, verifiedIds.size);
});

test('hinglish pack produces romanized Hinglish scaffolding', async () => {
  const doc = generateScript(await research('hinglish'), {
    language: 'hinglish',
    targetDurationSeconds: 360
  });
  const hook = doc.sections[0];
  const body = doc.sections.find((s) => s.type === 'body')!;
  assert.match(hook.narration, /ke baare mein|rahiye|sachhai/);
  assert.match(body.narration, /Sabse pehle|dhyan se|dilchchhi/);
  assert.match(doc.sections[doc.sections.length - 1].narration, /dosto|subscribe/);
  assert.equal(doc.language, 'hinglish');
});

test('rankFacts orders verified-first then by category priority', async () => {
  const report = await research();
  const ranked = rankFacts(report.facts);
  let seenUncertain = false;
  for (const fact of ranked) {
    if (fact.confidence === 'uncertain') {
      seenUncertain = true;
    } else {
      assert.ok(!seenUncertain, 'verified facts must all come before uncertain ones');
    }
  }
});

test('script generation fails without facts', async () => {
  const emptyResearch = {
    schemaVersion: 1 as const,
    topic: 'x',
    language: 'en' as const,
    requestedLanguage: 'en' as const,
    generatedAt: 'now',
    sources: [
      {id: 'w-1', title: 'X', url: 'https://example.org/x', kind: 'wikipedia' as const, fetchedAt: 'now', ok: true}
    ],
    facts: [],
    overview: 'ov',
    warnings: []
  };
  assert.throws(
    () => generateScript(emptyResearch, {language: 'en', targetDurationSeconds: 60}),
    /no facts available/
  );
});
