export const PRINTER_AUTHORIZATION_TIMEOUT_MS = 5_000;

export type PrinterPermissionFetcher = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/** Fetches only the current session permissions, with a bounded, fail-closed timeout. */
export async function requestPrinterPermissions(
  serverUrl: string,
  sessionToken: string,
  fetcher: PrinterPermissionFetcher = fetch,
  timeoutMs = PRINTER_AUTHORIZATION_TIMEOUT_MS,
): Promise<readonly string[] | null> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return null;

  const controller = new AbortController();
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let rejectTimeout!: (error: Error) => void;
  const timeout = new Promise<never>((_resolve, reject) => {
    rejectTimeout = reject;
  });
  timeoutHandle = setTimeout(() => {
    controller.abort();
    rejectTimeout(new Error("Authorization request timed out."));
  }, timeoutMs);

  try {
    const request = (async () => {
      const response = await fetcher(`${serverUrl}/api/auth/me`, {
        method: "GET",
        headers: { Authorization: `Bearer ${sessionToken}` },
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
      const permissions = (body as Record<string, unknown>).permissions;
      return Array.isArray(permissions) && permissions.every((item) => typeof item === "string")
        ? permissions as string[]
        : null;
    })();

    return await Promise.race([request, timeout]);
  } catch {
    // Network failures, aborts, malformed responses and timeout all fail closed.
    return null;
  } finally {
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
  }
}
