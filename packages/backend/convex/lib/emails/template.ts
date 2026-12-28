import type { ReactNode } from "react";
import { getSiteUrl } from "../site";
import type { EmailKind } from "../types";
import type { EmailOf } from "./data";

export type EmailContent = {
  subject: string;
  /** The heading. Leave it out when it is the subject. */
  title?: string;
  /** What the inbox shows after the subject. */
  preview: string;
  footnote?: ReactNode;
  body: ReactNode;
};

export type Templates<K extends EmailKind> = { [Kind in K]: (data: EmailOf<Kind>) => EmailContent };

export const links = {
  dashboard: () => `${getSiteUrl()}/dashboard`,
  upgrade: () => `${getSiteUrl()}/dashboard?action=upgrade`,
  settings: () => `${getSiteUrl()}/dashboard/settings`,
  download: () => `${getSiteUrl()}/download`,
  activity: () => `${getSiteUrl()}/dashboard/activity`,
  project: (id: string | undefined) =>
    `${getSiteUrl()}/dashboard/projects${id ? `/${encodeURIComponent(id)}` : ""}`,
  projectActivity: (id: string | undefined) =>
    `${getSiteUrl()}/dashboard/activity${id ? `/${encodeURIComponent(id)}` : ""}`,
  organization: (id: string) =>
    `${getSiteUrl()}/dashboard/organization?organization=${encodeURIComponent(id)}`,
  invitation: (id: string) => `${getSiteUrl()}/invite/${encodeURIComponent(id)}`,
};
