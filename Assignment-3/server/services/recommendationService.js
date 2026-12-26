// services/recommendationService.js
// PRD §6.3: Hybrid recommendation engine — content-based + collaborative filtering
// Trained on the Interaction collection that users generate through normal use & testing
const Interaction = require('../models/Interaction');
const Movie = require('../models/Movie');
const { rankCandidates } = require('./recommendationScoring');

class RecommendationService {
  /**
   * Generate a ranked "Recommended for You" rail for a given user.
   * Uses a hybrid scoring approach:
   *   1. Content-based: genre affinity scores from the user's watch history
   *   2. Collaborative: what movies other users who co-watched with this user have rated highly
   *   3. Completion boost: titles with high completion rate are scored higher
   *
   * @param {string} userId  - MongoDB ObjectId of the user
   * @param {number} limit   - How many recommendations to return (default 5)
   */
  async getRecommendationsForUser(userId, limit = 5) {
    // --- STEP 1: Get user's full watch interaction history ---
    const userInteractions = await Interaction.find({ userId }).lean();

    // If user has no history at all, return top-rated movies as a cold-start fallback
    if (!userInteractions || userInteractions.length === 0) {
      const topRated = await Movie.find({}).sort({ rating: -1 }).limit(limit);
      return { recommendations: topRated, method: 'cold-start-top-rated', source: 'No interaction history' };
    }

    // --- STEP 3: Collaborative filtering — find co-watchers & their high-rated titles ---
    const coWatcherUserIds = userInteractions
      .flatMap(i => i.coWatchedWith || [])
      .filter(Boolean);

    let coWatcherInteractions = [];
    if (coWatcherUserIds.length > 0) {
      // Find movies that co-watchers rated 4+ stars (but this user hasn't watched)
      coWatcherInteractions = await Interaction.find({
        userId: { $in: coWatcherUserIds },
        rating: { $gte: 4 },
        titleId: { $nin: userInteractions.map(interaction => interaction.titleId) }
      }).lean();
    }

    // --- STEP 4: Score all available movies ---
    const allMovies = await Movie.find({}).lean();
    const ranked = rankCandidates(userInteractions, coWatcherInteractions, allMovies, limit);

    return {
      recommendations: ranked.recommendations,
      method: 'hybrid-content-collaborative',
      genreAffinityUsed: ranked.genreAffinityUsed,
      collaborativeSignals: ranked.collaborativeSignals
    };
  }

  /**
   * "More Like This" rail — content-based only, using current movie's genres
   * @param {string} movieSlug - slug of movie to find similar titles for
   * @param {number} limit     - how many results to return
   */
  async getMoreLikeThis(movieSlug, limit = 5) {
    const movie = await Movie.findOne({ slug: movieSlug }).lean();
    if (!movie) return [];

    // Find movies sharing at least 1 genre, exclude the source movie
    const similar = await Movie.find({
      slug: { $ne: movieSlug },
      genres: { $in: movie.genres }
    }).sort({ rating: -1 }).limit(limit).lean();

    return similar;
  }
}

module.exports = new RecommendationService();
