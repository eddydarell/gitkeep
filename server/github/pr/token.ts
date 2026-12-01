import { execFile } from "node:child_process";

export type Env = Record<string, string | undefined>;
export type TokenResult = { token: string; source: string } | { error: "no-token" | "gh-missing" | "gh-failed"; message: string };
export type RunGh = (args: string[], env: Env) => Promise<string>;

const GH_TIMEOUT_MS = 10_000;

export const runGh: RunGh = (args, env) =>
  new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      { env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: GH_TIMEOUT_MS, killSignal: "SIGKILL" },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout).trim())),
    );
  });

/** GITHUB_TOKEN wins. Otherwise `gh auth token`, for GITKEEP_GH_ACCOUNT when set. */
export async function resolveToken(env: Env = process.env, gh: RunGh = runGh): Promise<TokenResult> {
  const fromEnv = env.GITHUB_TOKEN?.trim();
  if (fromEnv) return { token: fromEnv, source: "GITHUB_TOKEN" };

  // gh prefers these over its stored credentials.
  const childEnv: Env = { ...env };
  delete childEnv.GH_TOKEN;
  delete childEnv.GITHUB_TOKEN;
  const account = env.GITKEEP_GH_ACCOUNT?.trim();
  const args = ["auth", "token", "--hostname", "github.com", ...(account ? ["--user", account] : [])];
  try {
    const token = await gh(args, childEnv);
    if (!token) return { error: "no-token", message: "gh returned an empty token" };
    return { token, source: account ? `gh auth token --user ${account}` : "gh auth token" };
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return { error: "gh-missing", message: "gh is not installed" };
    return { error: "no-token", message: "gh has no token; run `gh auth login`" };
  }
}
