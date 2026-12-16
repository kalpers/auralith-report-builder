/** True on the build server. Used by the test tools, not by the app. */
export const isCi = () => Boolean(process.env.CI);
