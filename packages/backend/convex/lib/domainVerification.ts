const CLOUDFLARE_DOH = "https://cloudflare-dns.com/dns-query";
const GOOGLE_DOH = "https://dns.google/resolve";

interface DohAnswer {
  type?: number;
  data?: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

/** Splits a provider's comma-separated domain list into normalized hostnames. */
export function parseProviderDomains(domainList: string): string[] {
  return domainList
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** Matches an email domain against a provider domain, including subdomains. */
export function providerDomainMatches(emailDomain: string, domainList: string): boolean {
  const search = emailDomain.trim().toLowerCase();
  if (!search) return false;
  return parseProviderDomains(domainList).some(
    (domain) => search === domain || search.endsWith(`.${domain}`),
  );
}

/** Joins quoted TXT chunks and removes the DNS quoting. */
export function normalizeTxtData(data: string): string {
  const chunks = [...data.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? "");
  return chunks.length > 0 ? chunks.join("") : data;
}

function extractTxtRecords(response: DohResponse): string[] {
  if (!Array.isArray(response.Answer)) return [];
  return response.Answer.filter((answer) => answer.type === undefined || answer.type === 16)
    .map((answer) => normalizeTxtData(answer.data ?? ""))
    .filter(Boolean);
}

async function lookupWith(url: string, accept: string): Promise<string[]> {
  const response = await fetch(url, { headers: { accept } });
  if (!response.ok) throw new Error(`DNS lookup failed with status ${response.status}`);
  const body = (await response.json()) as DohResponse;
  if (body.Status !== undefined && body.Status !== 0) return [];
  return extractTxtRecords(body);
}

/** Resolves TXT records over DNS-over-HTTPS so this works in the Convex runtime. */
export async function lookupTxtRecords(name: string): Promise<string[]> {
  const query = `name=${encodeURIComponent(name)}&type=TXT`;
  try {
    return await lookupWith(`${CLOUDFLARE_DOH}?${query}`, "application/dns-json");
  } catch {
    return await lookupWith(`${GOOGLE_DOH}?${query}`, "application/json");
  }
}

/**
 * Checks that every domain publishes the verification record. The value may be
 * either `<identifier>=<token>` (the format shown in the dashboard) or `<token>`.
 */
export async function verifyDomainOwnership(
  domains: string[],
  identifier: string,
  token: string,
): Promise<{ verified: boolean; missing: string[] }> {
  const missing: string[] = [];
  for (const domain of domains) {
    const records = await lookupTxtRecords(`${identifier}.${domain}`);
    const expected = `${identifier}=${token}`;
    const found = records.some((record) => {
      const value = record.trim();
      return value === expected || value === token;
    });
    if (!found) missing.push(domain);
  }
  return { verified: missing.length === 0, missing };
}
