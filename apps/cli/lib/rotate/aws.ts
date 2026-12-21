import { createHash, createHmac } from "node:crypto";
import {
  type CreatedCredential,
  type RotateOptions,
  type RotationAdapter,
  type RotationAdapterFactory,
  type RotationDeps,
  RotationError,
} from "./types";

const IAM_ENDPOINT = "https://iam.amazonaws.com";
const IAM_VERSION = "2010-05-08";
const AWS_FORMAT_HINT =
  'Store the credential as JSON ({"accessKeyId":"...","secretAccessKey":"..."}) or as <accessKeyId>:<secretAccessKey>.';

type AwsValueFormat = "json-lower" | "json-upper" | "pair";

interface ParsedAwsCredential {
  accessKeyId: string;
  secretAccessKey: string;
  format: AwsValueFormat;
}

interface AwsAdminCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  userName?: string;
}

function parseAwsCredential(value: string): ParsedAwsCredential {
  const trimmed = value.trim();

  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new RotationError("AWS credential is not valid JSON.", {
        code: "USAGE",
        hint: AWS_FORMAT_HINT,
      });
    }
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const id = record.accessKeyId ?? record.AccessKeyId;
      const secret = record.secretAccessKey ?? record.SecretAccessKey;
      if (
        typeof id === "string" &&
        id.length > 0 &&
        typeof secret === "string" &&
        secret.length > 0
      ) {
        const format: AwsValueFormat =
          "accessKeyId" in record || "secretAccessKey" in record ? "json-lower" : "json-upper";
        return { accessKeyId: id, secretAccessKey: secret, format };
      }
    }
    throw new RotationError("AWS credential JSON is missing accessKeyId or secretAccessKey.", {
      code: "USAGE",
      hint: AWS_FORMAT_HINT,
    });
  }

  const separator = trimmed.indexOf(":");
  if (separator > 0) {
    const id = trimmed.slice(0, separator).trim();
    const secret = trimmed.slice(separator + 1);
    if (/^[A-Za-z0-9]{16,128}$/.test(id) && secret.length > 0) {
      return { accessKeyId: id, secretAccessKey: secret, format: "pair" };
    }
  }

  throw new RotationError("Unsupported AWS credential format.", {
    code: "USAGE",
    hint: AWS_FORMAT_HINT,
  });
}

function formatAwsCredential(format: AwsValueFormat, id: string, secret: string): string {
  if (format === "json-lower") return JSON.stringify({ accessKeyId: id, secretAccessKey: secret });
  if (format === "json-upper") return JSON.stringify({ AccessKeyId: id, SecretAccessKey: secret });
  return `${id}:${secret}`;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalQuery(url: URL): string {
  return [...url.searchParams.entries()]
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
    .sort(([aKey, aValue], [bKey, bValue]) =>
      aKey === bKey ? aValue.localeCompare(bValue) : aKey.localeCompare(bKey),
    )
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

function formatAmzDate(date: Date): string {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

function normalizeHeaderValue(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function signAwsRequest(args: {
  method: string;
  url: URL;
  body: string;
  headers: Record<string, string>;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  service: string;
  now: Date;
}): Record<string, string> {
  const amzDate = formatAmzDate(args.now);
  const dateStamp = amzDate.slice(0, 8);

  const headers: Record<string, string> = {
    ...args.headers,
    host: args.url.host,
    "x-amz-date": amzDate,
  };
  if (args.sessionToken) headers["x-amz-security-token"] = args.sessionToken;

  const normalized = new Map<string, string>();
  for (const [name, value] of Object.entries(headers)) {
    normalized.set(name.toLowerCase(), normalizeHeaderValue(value));
  }
  const sortedNames = [...normalized.keys()].sort();
  const canonicalHeaders = sortedNames.map((name) => `${name}:${normalized.get(name)}\n`).join("");
  const signedHeaders = sortedNames.join(";");

  const canonicalRequest = [
    args.method.toUpperCase(),
    args.url.pathname || "/",
    canonicalQuery(args.url),
    canonicalHeaders,
    signedHeaders,
    sha256Hex(args.body),
  ].join("\n");

  const credentialScope = `${dateStamp}/${args.region}/${args.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${args.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, args.region);
  const kService = hmac(kRegion, args.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign).toString("hex");

  const requestHeaders: Record<string, string> = {};
  for (const [name, value] of normalized) {
    // fetch sets Host from the URL; sign the value it will send without overriding it.
    if (name !== "host") requestHeaders[name] = value;
  }
  requestHeaders.authorization = `AWS4-HMAC-SHA256 Credential=${args.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return requestHeaders;
}

function unescapeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(parseInt(decimal, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlValue(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return match ? unescapeXml(match[1]!.trim()) : undefined;
}

function awsError(text: string): { code?: string; message?: string } {
  return {
    code: xmlValue(text, "Code"),
    message: xmlValue(text, "Message"),
  };
}

function isAuthError(status: number, code: string | undefined): boolean {
  if (status === 401 || status === 403) return true;
  return (
    code === "AccessDenied" ||
    code === "InvalidClientTokenId" ||
    code === "SignatureDoesNotMatch" ||
    code === "ExpiredToken" ||
    code === "UnauthorizedOperation"
  );
}

export class AwsIamAdapter implements RotationAdapter {
  readonly id = "aws" as const;
  readonly label = "AWS IAM";

  constructor(
    private readonly deps: RotationDeps,
    private readonly admin: AwsAdminCredentials,
  ) {}

  private async call(action: string, params: Record<string, string>): Promise<string> {
    const endpoint = this.deps.env.AWS_ENDPOINT_URL?.trim() || IAM_ENDPOINT;
    const url = new URL(endpoint);
    url.pathname = "/";
    url.search = "";

    const body = new URLSearchParams({
      Action: action,
      Version: IAM_VERSION,
      ...params,
    }).toString();
    const now = new Date((this.deps.now ?? Date.now)());
    const headers = signAwsRequest({
      method: "POST",
      url,
      body,
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      accessKeyId: this.admin.accessKeyId,
      secretAccessKey: this.admin.secretAccessKey,
      sessionToken: this.admin.sessionToken,
      region: this.admin.region,
      service: "iam",
      now,
    });

    const response = await this.deps.fetch(url.toString(), { method: "POST", headers, body });
    const text = await response.text();
    if (!response.ok) {
      const { code, message } = awsError(text);
      const detail =
        code && message ? `${code}: ${message}` : message || code || `HTTP ${response.status}`;
      if (isAuthError(response.status, code)) {
        throw new RotationError(`AWS rejected the admin credentials: ${detail}`, {
          code: "AUTH",
          hint: "Check AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY (and AWS_SESSION_TOKEN), and that they may call iam:CreateAccessKey and iam:DeleteAccessKey.",
        });
      }
      if (code === "LimitExceeded") {
        throw new RotationError(`AWS IAM refused to create another access key: ${detail}`, {
          hint: "An IAM user can have at most two access keys. Delete an unused key and retry.",
        });
      }
      throw new RotationError(`AWS IAM ${action} failed: ${detail}`);
    }
    return text;
  }

  async create(oldValue: string): Promise<CreatedCredential> {
    const old = parseAwsCredential(oldValue);
    const params: Record<string, string> = {};
    if (this.admin.userName) params.UserName = this.admin.userName;

    const text = await this.call("CreateAccessKey", params);
    const accessKeyId = xmlValue(text, "AccessKeyId");
    const secretAccessKey = xmlValue(text, "SecretAccessKey");
    if (!accessKeyId || !secretAccessKey) {
      throw new RotationError("AWS IAM did not return a new access key.");
    }

    return {
      value: formatAwsCredential(old.format, accessKeyId, secretAccessKey),
      oldCredentialLabel: `AWS IAM access key ${old.accessKeyId}`,
      newCredentialLabel: `AWS IAM access key ${accessKeyId}`,
    };
  }

  async revoke(oldValue: string): Promise<void> {
    const old = parseAwsCredential(oldValue);
    const params: Record<string, string> = { AccessKeyId: old.accessKeyId };
    if (this.admin.userName) params.UserName = this.admin.userName;

    try {
      await this.call("DeleteAccessKey", params);
    } catch (err) {
      // A key that is already gone is already revoked.
      if (err instanceof RotationError && /NoSuchEntity/.test(err.message)) return;
      throw err;
    }
  }

  async discard(created: CreatedCredential): Promise<void> {
    const next = parseAwsCredential(created.value);
    const params: Record<string, string> = { AccessKeyId: next.accessKeyId };
    if (this.admin.userName) params.UserName = this.admin.userName;
    try {
      await this.call("DeleteAccessKey", params);
    } catch {
      // Best-effort cleanup only.
    }
  }
}

export const awsRotationAdapterFactory: RotationAdapterFactory = {
  id: "aws",
  label: "AWS IAM",
  aliases: ["aws", "iam", "aws-iam"],
  async create(options: RotateOptions, deps: RotationDeps) {
    const accessKeyId = deps.env.AWS_ACCESS_KEY_ID?.trim();
    const secretAccessKey = deps.env.AWS_SECRET_ACCESS_KEY;
    if (!accessKeyId || !secretAccessKey) {
      throw new RotationError("AWS admin credentials not found.", {
        code: "AUTH",
        hint: "Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (plus AWS_SESSION_TOKEN for temporary credentials).",
      });
    }

    // IAM's global endpoint always signs with us-east-1. A custom endpoint
    // (LocalStack, GovCloud, or another partition) may use its own region.
    const endpointUrl = deps.env.AWS_ENDPOINT_URL?.trim();
    const region = endpointUrl
      ? options.awsRegion?.trim() ||
        deps.env.AWS_REGION?.trim() ||
        deps.env.AWS_DEFAULT_REGION?.trim() ||
        "us-east-1"
      : "us-east-1";

    return new AwsIamAdapter(deps, {
      accessKeyId,
      secretAccessKey,
      sessionToken: deps.env.AWS_SESSION_TOKEN?.trim() || undefined,
      region,
      userName: options.awsUserName?.trim() || undefined,
    });
  },
};
