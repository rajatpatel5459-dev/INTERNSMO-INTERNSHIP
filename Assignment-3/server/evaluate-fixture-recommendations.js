const fs = require('node:fs');
const path = require('node:path');
const catalogue = require('./fixtures/acceptanceDataset.json');
const fixture = require('./fixtures/recommendationEvaluation.json');
const { rankCandidates, precisionAtK } = require('./services/recommendationScoring');

function evaluateFixture() {
  const k = fixture.k;
  if (!Number.isInteger(k) || k < 1) throw new Error('Fixture k must be a positive integer.');
  const movies = [...catalogue.titles, ...fixture.evaluationOnlyCandidates];
  const movieBySlug = new Map(movies.map(movie => [movie.slug, movie]));
  if (movieBySlug.size !== movies.length) throw new Error('Evaluation candidate slugs must be unique.');

  const trainingInteractions = fixture.trainingInteractions;
  const judgments = fixture.heldOutJudgments;
  if (!Array.isArray(trainingInteractions) || !trainingInteractions.length ||
      !Array.isArray(judgments) || !judgments.length) {
    throw new Error('Evaluation requires training interactions and held-out judgments.');
  }
  for (const interaction of trainingInteractions) {
    if (!interaction.userId || !movieBySlug.has(interaction.titleId) ||
        !Array.isArray(interaction.genresWatched) || !Array.isArray(interaction.coWatchedWith)) {
      throw new Error('Every training interaction needs known user/title IDs and genre/co-watcher arrays.');
    }
  }

  const resultRows = [];
  const seenJudgmentUsers = new Set();
  for (const judgment of judgments) {
    if (typeof judgment.userId !== 'string' || seenJudgmentUsers.has(judgment.userId) ||
        !Array.isArray(judgment.relevantMovieSlugs) || judgment.relevantMovieSlugs.length === 0) {
      throw new Error('Each held-out judgment needs a unique user ID and non-empty relevance labels.');
    }
    seenJudgmentUsers.add(judgment.userId);
    const userInteractions = trainingInteractions.filter(item => item.userId === judgment.userId);
    if (!userInteractions.length) throw new Error(`No training history exists for ${judgment.userId}.`);
    const seenTitles = new Set(userInteractions.map(item => item.titleId));
    const relevanceSet = new Set(judgment.relevantMovieSlugs);
    if (relevanceSet.size !== judgment.relevantMovieSlugs.length ||
        judgment.relevantMovieSlugs.some(slug => !movieBySlug.has(slug) || seenTitles.has(slug))) {
      throw new Error(`Held-out labels for ${judgment.userId} are duplicate, unknown, or overlap their own training history.`);
    }

    const ranked = rankCandidates(userInteractions, trainingInteractions, movies, k);
    const recommendedSlugs = ranked.recommendations.map(movie => movie.slug);
    resultRows.push({
      userId: judgment.userId,
      precisionAtK: precisionAtK(recommendedSlugs, judgment.relevantMovieSlugs, k),
      recommendedSlugs,
      recommendedCount: recommendedSlugs.length,
      relevantCount: relevanceSet.size,
      collaborativeSignals: ranked.collaborativeSignals
    });
  }

  const meanPrecisionAtK = resultRows.reduce((sum, row) => sum + row.precisionAtK, 0) / resultRows.length;
  return {
    evaluation: `Precision@${k}`,
    dataSource: fixture.source,
    candidateCount: movies.length,
    caseCount: resultRows.length,
    meanPrecisionAtK,
    resultRows
  };
}

function main() {
  const result = evaluateFixture();
  const output = `${JSON.stringify(result, null, 2)}\n`;
  const outputPath = process.argv[2];
  if (outputPath) {
    const resolvedPath = path.resolve(process.cwd(), outputPath);
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    fs.writeFileSync(resolvedPath, output, { flag: 'w' });
  }
  process.stdout.write(output);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`Fixture recommendation evaluation failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { evaluateFixture };
