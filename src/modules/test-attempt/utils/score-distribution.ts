export interface ScoreRange {
    min: number;
    max: number;
    bucketSize: number;
}

export const FULL_TEST_RANGE: ScoreRange = { min: 400, max: 1600, bucketSize: 100 };
export const CHECK_IN_RANGE: ScoreRange = { min: 200, max: 800, bucketSize: 50 };

export interface ScoreBucket {
    bucketStart: number;
    bucketEnd: number;
    count: number;
}

export interface ScoreDistribution {
    yourScore: number;
    percentile: number;
    totalAttempts: number;
    buckets: ScoreBucket[];
}

export function buildScoreDistribution(
    scores: number[],
    yourScore: number,
    range: ScoreRange = FULL_TEST_RANGE,
): ScoreDistribution {
    const buckets: ScoreBucket[] = [];

    for (let start = range.min; start < range.max; start += range.bucketSize) {
        buckets.push({ bucketStart: start, bucketEnd: start + range.bucketSize, count: 0 });
    }

    for (const score of scores) {
        const index = Math.min(
            buckets.length - 1,
            Math.max(0, Math.floor((score - range.min) / range.bucketSize)),
        );

        buckets[index].count += 1;
    }

    const countBelow = scores.filter((score) => score < yourScore).length;
    const percentile = Math.round((countBelow / scores.length) * 100);

    return {
        yourScore,
        percentile,
        totalAttempts: scores.length,
        buckets,
    };
}