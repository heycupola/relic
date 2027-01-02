import { type FetchLike, githubJson, resolveGitHubToken } from "../scan/github";

export class ReviewError extends Error {
  override name = "ReviewError";
}

export interface ReviewDeps {
  fetch: FetchLike;
  env: Record<string, string | undefined>;
  readFile: (path: string) => Promise<string>;
}

export interface PullRequest {
  owner: string;
  repo: string;
  number: number;
  /** The newest commit of the pull request. An approval of an older one doesn't count. */
  head: string;
}

interface Review {
  user?: { login?: string } | null;
  state?: string;
  commit_id?: string | null;
}

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const PAGE_SIZE = 100;

export function parseReviewers(values: readonly string[]): string[] {
  const logins = values.flatMap((value) => value.split(/[\s,]+/)).filter(Boolean);
  const reviewers = logins.map((login) => login.replace(/^@/, ""));
  if (reviewers.some((login) => !LOGIN.test(login))) {
    throw new ReviewError(
      "--reviewer takes GitHub user names. For a team, require a review from code owners in GitHub.",
    );
  }
  return reviewers;
}

/** The pull request that this GitHub Actions job runs for. */
export async function currentPullRequest(deps: ReviewDeps): Promise<PullRequest> {
  const path = deps.env.GITHUB_EVENT_PATH;
  let event: {
    pull_request?: { number?: unknown; head?: { sha?: unknown } };
    repository?: { full_name?: unknown };
  } = {};
  if (path) {
    try {
      event = JSON.parse(await deps.readFile(path)) ?? {};
    } catch {
      throw new ReviewError("Could not read the GitHub event of this job.");
    }
  }
  const { number, head } = event.pull_request ?? {};
  const name = event.repository?.full_name;
  const match = typeof name === "string" ? /^([\w.-]+)\/([\w.-]+)$/.exec(name) : null;
  if (!match || !Number.isInteger(number) || typeof head?.sha !== "string") {
    throw new ReviewError("--reviewer needs a GitHub Actions job that runs for a pull request.");
  }
  return { owner: match[1]!, repo: match[2]!, number: number as number, head: head.sha };
}

/** The first of `reviewers` whose last review approves the newest commit, or null. */
export async function findApproval(
  reviewers: readonly string[],
  pull: PullRequest,
  deps: ReviewDeps,
): Promise<string | null> {
  const token = await resolveGitHubToken(deps);
  const last = new Map<string, Review>();
  for (let page = 1; ; page++) {
    const reviews = await githubJson<Review[]>(
      deps,
      token,
      `/repos/${pull.owner}/${pull.repo}/pulls/${pull.number}/reviews?per_page=${PAGE_SIZE}&page=${page}`,
    );
    if (!Array.isArray(reviews)) throw new ReviewError("GitHub did not return the reviews.");
    for (const review of reviews) {
      // A comment doesn't change an earlier approval or refusal.
      if (!["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state ?? "")) continue;
      if (review.user?.login) last.set(review.user.login.toLowerCase(), review);
    }
    if (reviews.length < PAGE_SIZE) break;
  }
  return (
    reviewers.find((login) => {
      const review = last.get(login.toLowerCase());
      return review?.state === "APPROVED" && review.commit_id === pull.head;
    }) ?? null
  );
}
