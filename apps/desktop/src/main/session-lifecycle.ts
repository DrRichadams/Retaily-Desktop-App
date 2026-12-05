export interface MainSessionSnapshot {
  readonly token: string;
  readonly generation: number;
}

export class SessionAuthorizationExpired extends Error {
  constructor() {
    super("The authenticated session changed before the operation could commit.");
    this.name = "SessionAuthorizationExpired";
  }
}

/** Main-process session state and commit ordering; no renderer input participates. */
export function createMainSessionLifecycle(initialToken: string | null = null) {
  let token = initialToken;
  let generation = 0;
  let lifecycleQueue: Promise<void> = Promise.resolve();

  function exclusively<T>(operation: () => Promise<T> | T): Promise<T> {
    const result = lifecycleQueue.then(operation);
    lifecycleQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  function snapshot(): MainSessionSnapshot | null {
    return token === null ? null : { token, generation };
  }

  function isCurrent(candidate: MainSessionSnapshot): boolean {
    return token !== null && token === candidate.token && generation === candidate.generation;
  }

  return {
    currentToken(): string | null {
      return token;
    },
    snapshot,
    isCurrent,
    async authorize(
      permission: string | readonly string[],
      loadPermissions: (sessionToken: string) => Promise<readonly string[] | null>,
    ): Promise<MainSessionSnapshot | null> {
      const candidate = snapshot();
      if (!candidate) return null;
      let permissions: readonly string[] | null;
      try {
        permissions = await loadPermissions(candidate.token);
      } catch {
        return null;
      }
      const required = typeof permission === "string" ? [permission] : permission;
      return permissions?.some((item) => required.includes(item)) && isCurrent(candidate)
        ? candidate
        : null;
    },
    async replaceToken(nextToken: string): Promise<void> {
      await exclusively(() => {
        generation += 1;
        token = nextToken;
      });
    },
    async invalidate(): Promise<string | null> {
      return exclusively(() => {
        const previousToken = token;
        generation += 1;
        token = null;
        return previousToken;
      });
    },
    /**
     * The commit callback and session changes share one FIFO lock. If this enters
     * first, lifecycle changes wait for it to finish. Otherwise stale commits fail.
     */
    commitIfCurrent<T>(candidate: MainSessionSnapshot, commit: () => Promise<T>): Promise<T> {
      return exclusively(async () => {
        if (!isCurrent(candidate)) throw new SessionAuthorizationExpired();
        return commit();
      });
    },
  };
}
