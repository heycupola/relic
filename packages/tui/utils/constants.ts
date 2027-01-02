import { SITE_URL } from "@repo/auth";

export const CHAR_LIMITS = {
  envName: 30,
  folderName: 30,
  secretKey: 100,
  secretValue: 1000,
  email: 100,
} as const;

export const PRICING = {
  collaboratorPrice: "$1/month",
  projectPrice: "$2/month",
} as const;

export const DASHBOARD_URL = `${SITE_URL}/dashboard`;

/** The page that approves a device. A browser does not send what follows the `#`. */
export const deviceApprovalUrl = (code: string) => `${DASHBOARD_URL}/unlock-device#${code}`;
