export type Params = Record<string, string | number | boolean | null | undefined>;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function cleanParams(params: Params): [string, string][] {
  return Object.entries(params)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== null && entry[1] !== undefined && entry[1] !== "")
    .map(([k, v]) => [k, String(v)] as [string, string])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

const cache = new Map<string, Promise<unknown>>();

export function fetchJson<T>(endpoint: string, params: Params = {}, signal?: AbortSignal): Promise<T> {
  const url = `/api/${endpoint}?${new URLSearchParams(cleanParams(params)).toString()}`;
  const cached = cache.get(url);
  if (cached) return cached as Promise<T>;
  const request = fetch(url, { signal, headers: { Accept: "application/json" }, credentials: "same-origin" }).then(
    async (response) => {
      if (!response.ok) {
        let message = `Request failed (${response.status}).`;
        try {
          const body = (await response.json()) as { error?: unknown };
          if (typeof body.error === "string") message = body.error;
        } catch {
          /* keep the generic message */
        }
        throw new ApiError(message, response.status);
      }
      return (await response.json()) as T;
    },
  );
  cache.set(url, request);
  request.catch(() => cache.delete(url));
  return request;
}
