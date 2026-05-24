import type { EmailAccount } from "./accountParser.js";
import { extractAuthEmail, is401LikeAuth, isEnabledAuth, isOutlookEmail, type CpaAuthJson, type CpaManagementEntry } from "./cpaAuth.js";

export interface ClassifyCpaAuthEntriesInput {
  entries: CpaManagementEntry[];
  authFiles: Record<string, CpaAuthJson | null | undefined>;
  emailAccounts: EmailAccount[];
}

export interface CpaRepairTarget {
  entry: CpaManagementEntry;
  auth: CpaAuthJson | null;
  name: string;
  email: string;
  account?: EmailAccount;
}

export interface IgnoredCpaAuth {
  name: string;
  reason: "disabled" | "not_401" | "missing_email" | "not_outlook";
}

export interface ClassifyCpaAuthEntriesResult {
  targets: CpaRepairTarget[];
  ignored: IgnoredCpaAuth[];
}

export function classifyCpaAuthEntries(input: ClassifyCpaAuthEntriesInput): ClassifyCpaAuthEntriesResult {
  const accountByEmail = new Map(input.emailAccounts.map((account) => [account.email.toLowerCase(), account]));
  const targets: CpaRepairTarget[] = [];
  const ignored: IgnoredCpaAuth[] = [];

  for (const entry of input.entries) {
    const name = stringValue(entry.name) || stringValue(entry.id);
    const auth = name ? input.authFiles[name] ?? null : null;

    if (!isEnabledAuth(entry, auth)) {
      ignored.push({ name, reason: "disabled" });
      continue;
    }
    if (!is401LikeAuth(entry, auth)) {
      ignored.push({ name, reason: "not_401" });
      continue;
    }

    const email = extractAuthEmail(entry, auth);
    if (!email) {
      ignored.push({ name, reason: "missing_email" });
      continue;
    }
    if (!isOutlookEmail(email)) {
      ignored.push({ name, reason: "not_outlook" });
      continue;
    }
    const account = accountByEmail.get(email.toLowerCase());

    targets.push({
      entry,
      auth,
      name,
      email,
      account
    });
  }

  return { targets, ignored };
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
