/** Error thrown by apiFetch: carries the HTTP status and the parsed JSON body. */
export type ApiError = Error & { status?: number; data?: any; isNetworkError?: boolean };

type RawResponse = { ok: boolean; status: number; text: string };

// Identical GETs that overlap share one request: opening a page asks for the
// same lists from the shell and from the module. Any write empties the map
// when it starts and when it ends, so a read never joins a request that may
// have been answered before the write.
const inFlight = new Map<string, Promise<RawResponse>>();

// The control framework is versioned reference data, the same for every
// organisation and changed only by a database migration.
const REFERENCE_PATHS = new Set(["/api/v1/framework/active"]);
const REFERENCE_TTL_MS = 5 * 60_000;
const reference = new Map<string, { at: number; raw: RawResponse }>();

async function send(path: string, init: RequestInit): Promise<RawResponse> {
  const res = await fetch(path, init);
  return { ok: res.ok, status: res.status, text: await res.text() };
}

function sharedGet(path: string, init: RequestInit): Promise<RawResponse> {
  const known = reference.get(path);
  if (known && Date.now() - known.at < REFERENCE_TTL_MS) return Promise.resolve(known.raw);
  const running = inFlight.get(path);
  if (running) return running;
  const request = send(path, init)
    .then((raw) => {
      if (raw.ok && REFERENCE_PATHS.has(path)) reference.set(path, { at: Date.now(), raw });
      return raw;
    })
    .finally(() => {
      if (inFlight.get(path) === request) inFlight.delete(path);
    });
  inFlight.set(path, request);
  return request;
}

async function write(path: string, init: RequestInit): Promise<RawResponse> {
  inFlight.clear();
  try {
    return await send(path, init);
  } finally {
    inFlight.clear();
  }
}

export async function apiFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.headers) {
    Object.assign(headers, init.headers as Record<string, string>);
  }
  if (!(init?.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const request: RequestInit = { ...init, headers, credentials: "include", cache: "no-store" };
  let res: RawResponse;
  try {
    // Only plain GETs are shared; one with its own options is sent as asked.
    if (!init) res = await sharedGet(path, request);
    else if ((init.method || "GET").toUpperCase() === "GET") res = await send(path, request);
    else res = await write(path, request);
  } catch {
    throw Object.assign(
      new Error("Unable to reach Chainmark. Check your internet connection and try again."),
      { isNetworkError: true },
    );
  }

  const text = res.text;
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = data?.error || `Request failed (${res.status})`;
    throw Object.assign(new Error(msg), { status: res.status, data });
  }
  return data as T;
}

export function statusDotColor(status?: string | null): string {
  switch (status) {
    case "Compliant":
    case "clean":
    case "verified":
    case "approved":
    case "reviewed_approved":
    case "network_connected":
    case "fixed":
    case "not_affected":
    case "closed":
    case "A":
    case "B":
      return "bg-[#15604D]";
    case "NotCompliant":
    case "infected":
    case "contradiction":
    case "rejected":
    case "reviewed_rejected":
    case "affected":
    case "critical":
    case "blocked":
    case "F":
      return "bg-[#B32837]";
    case "warning":
    case "investigating":
    case "in_progress":
    case "network_invited":
    case "pending":
    case "high":
    case "C":
    case "D":
      return "bg-[#8B5100]";
    default:
      return "bg-[#546174]";
  }
}

export function gradeTextClass(grade?: string | null): string {
  switch (grade) {
    case "A":
    case "B":
      return "text-[#15604D]";
    case "C":
    case "D":
      return "text-[#8B5100]";
    case "F":
      return "text-[#B32837]";
    default:
      return "text-[#39475C]";
  }
}

export function formatLabel(raw?: string | null): string {
  if (!raw) return "Unscored";
  const map: Record<string, string> = {
    private_only: "Private",
    network_invited: "Invited",
    network_connected: "Connected",
    reviewed_approved: "Approved",
    reviewed_rejected: "Rejected",
    not_affected: "Not affected",
    in_progress: "In progress",
    NotCompliant: "Failing",
    OutOfScope: "Out of scope",
    NotScored: "Not scored",
    vendor_official: "Vendor official",
    client_ai_private: "Client AI draft",
    trust_centre_public: "Trust centre",
  };
  if (map[raw]) return map[raw];
  return raw.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
