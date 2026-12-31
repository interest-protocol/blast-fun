/** Acquired only when the shared 100-coin preload actually needs a reader request. */
export const trendingPreloadKey = (namespace: string) => `${namespace}:app-trending:v1:preload:all`;
