const assert = require('node:assert/strict');
const {
  buildUserSignals,
  scoreCandidate,
  rankCandidates,
  precisionAtK
} = require('./services/recommendationScoring');

const history = [{
  titleId: 'watched',
  watchedSeconds: 3600,
  completed: false,
  rating: 4,
  genresWatched: ['Sci-Fi']
}];
const { genreAffinityMap } = buildUserSignals(history);
assert.equal(genreAffinityMap['Sci-Fi'], 1.3);
assert.equal(
  scoreCandidate({ slug: 'next', genres: ['Sci-Fi'], rating: 8 }, history, genreAffinityMap, new Set()).score,
  4.2
);
assert.equal(
  scoreCandidate({ slug: 'watched', genres: ['Sci-Fi'], rating: 8 }, [{ ...history[0], completed: true }], genreAffinityMap, new Set()),
  null
);
assert.equal(precisionAtK(['a', 'b', 'c', 'd', 'e'], ['a', 'c', 'f'], 5), 0.4);

const ranked = rankCandidates(
  [{
    userId: 'viewer',
    titleId: 'watched',
    completed: true,
    rating: 5,
    genresWatched: ['Sci-Fi'],
    coWatchedWith: ['co-watcher']
  }],
  [{ userId: 'co-watcher', titleId: 'collaborative-pick', rating: 4 }],
  [
    { slug: 'watched', genres: ['Sci-Fi'], rating: 10 },
    { slug: 'genre-pick', genres: ['Sci-Fi'], rating: 6 },
    { slug: 'collaborative-pick', genres: [], rating: 6 },
    { slug: 'unrelated', genres: [], rating: 6 }
  ],
  3
);
assert.deepEqual(ranked.recommendations.map(movie => movie.slug), [
  'collaborative-pick',
  'genre-pick',
  'unrelated'
]);
assert.equal(ranked.collaborativeSignals, 1);

const fixtureEvaluation = require('./evaluate-fixture-recommendations').evaluateFixture();
assert.equal(fixtureEvaluation.caseCount, 3);
assert.ok(fixtureEvaluation.resultRows.every(row => row.recommendedCount === 5));
assert.ok(fixtureEvaluation.meanPrecisionAtK >= 0.6);

async function verifyRecommendationServiceUsesHybridRanking() {
  const Interaction = require('./models/Interaction');
  const Movie = require('./models/Movie');
  const recommendationService = require('./services/recommendationService');
  const originalInteractionFind = Interaction.find;
  const originalMovieFind = Movie.find;
  const viewerHistory = [{
    userId: 'viewer',
    titleId: 'watched',
    completed: true,
    rating: 5,
    genresWatched: ['Sci-Fi'],
    coWatchedWith: ['co-watcher']
  }];
  const coWatcherHistory = [{ userId: 'co-watcher', titleId: 'collaborative-pick', rating: 4 }];
  const candidates = [
    { slug: 'watched', genres: ['Sci-Fi'], rating: 10 },
    { slug: 'genre-pick', genres: ['Sci-Fi'], rating: 6 },
    { slug: 'collaborative-pick', genres: [], rating: 6 },
    { slug: 'unrelated', genres: [], rating: 6 }
  ];

  try {
    Interaction.find = query => ({
      lean: async () => typeof query.userId === 'string' ? viewerHistory : coWatcherHistory
    });
    Movie.find = () => ({ lean: async () => candidates });
    const result = await recommendationService.getRecommendationsForUser('viewer', 3);
    assert.equal(result.method, 'hybrid-content-collaborative');
    assert.equal(result.collaborativeSignals, 1);
    assert.deepEqual(result.recommendations.map(movie => movie.slug), [
      'collaborative-pick',
      'genre-pick',
      'unrelated'
    ]);
  } finally {
    Interaction.find = originalInteractionFind;
    Movie.find = originalMovieFind;
  }
}

verifyRecommendationServiceUsesHybridRanking()
  .then(() => console.log('Recommendation scoring and Precision@K tests passed.'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
