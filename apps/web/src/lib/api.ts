/** Error thrown by apiFetch: carries the HTTP status and the parsed JSON body. */
export type ApiError = Error & { status?: number; data?: any; isNetworkError?: boolean };

export async function apiFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.headers) {
    Object.assign(headers, init.headers as Record<string, string>);
  }
  if (!(init?.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      credentials: "include",
      cache: "no-store",
    });
  } catch {
    throw Object.assign(
      new Error("Unable to reach Chainmark. Check your internet connection and try again."),
      { isNetworkError: true },
    );
  }

  const text = await res.text();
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
