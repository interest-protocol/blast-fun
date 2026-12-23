// A hook can export another checkout's repository, index and object paths.
// Let Git discover the checkout from each subprocess's working directory.
export const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')),
);
