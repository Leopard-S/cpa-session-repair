export type CpaManagementEntry = Record<string, unknown> & {
  name?: string;
  status?: string;
  status_message?: string;
  label?: string;
  email?: string;
  account?: string;
  disabled?: boolean | string | number;
};

export type CpaAuthJson = Record<string, unknown> & {
  type?: string;
  email?: string;
  plan_type?: string;
  chatgpt_plan_type?: string;
  disabled?: boolean | string | number;
};

export function isPlusAuth(entry: CpaManagementEntry, auth?: CpaAuthJson | null): boolean {
  const plan = firstString(auth?.plan_type, auth?.chatgpt_plan_type).toLowerCase();
  if (plan === "plus" || plan === "pro" || plan.includes("plus")) {
    return true;
  }

  const haystack = [entry.name, entry.label, entry.email].filter(Boolean).join(" ").toLowerCase();
  return /(^|[-_\s])plus($|[-_.\s])/.test(haystack);
}

export function is401LikeAuth(entry: CpaManagementEntry, auth?: CpaAuthJson | null): boolean {
  const values: string[] = [];
  collectStrings(entry, values);
  if (auth) {
    collectStrings(auth, values);
  }
  const haystack = values.join(" ").toLowerCase();

  return (
    haystack.includes("401") ||
    haystack.includes("unauthorized") ||
    haystack.includes("invalid token") ||
    haystack.includes("invalid_token") ||
    haystack.includes("token_invalidated") ||
    haystack.includes("authentication token has been invalidated") ||
    haystack.includes("token expired")
  );
}

export function isEnabledAuth(entry: CpaManagementEntry, auth?: CpaAuthJson | null): boolean {
  return !truthy(entry.disabled) && !truthy(auth?.disabled);
}

export function isOutlookAuth(entry: CpaManagementEntry, auth?: CpaAuthJson | null): boolean {
  return isOutlookEmail(extractAuthEmail(entry, auth));
}

export function isOutlookEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return ["outlook.com", "hotmail.com", "live.com", "msn.com"].includes(domain);
}

export function makeCpaFileName(email: string, planType = "plus"): string {
  const safeEmail = email.trim().replace(/[^A-Za-z0-9._-]/g, "_");
  const safePlan = planType.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "_") || "plus";
  return `codex-${safeEmail}-${safePlan}.json`;
}

export function extractAuthEmail(entry: CpaManagementEntry, auth?: CpaAuthJson | null): string {
  return firstString(auth?.email, entry.email, entry.account, entry.label);
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

function collectStrings(value: unknown, out: string[]) {
  if (typeof value === "string") {
    if (value.trim()) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
}

function truthy(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    return ["1", "true", "yes", "disabled"].includes(value.trim().toLowerCase());
  }
  return false;
}
