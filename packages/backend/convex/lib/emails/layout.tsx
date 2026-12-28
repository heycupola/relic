import {
  Body,
  Button,
  Container,
  Head,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { CSSProperties, ReactNode } from "react";
import { getSiteUrl } from "../site";

const SANS =
  "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

const INK = "#0E0E0E";
const GRAY = "#666666";
const LINE = "#E5E5E5";
const PAGE = "#FAFAF9";

// Mail apps that support dark mode through CSS get the website's dark colors. The others show the
// light version, or invert it on their own.
const css = (siteUrl: string) => `
@font-face{font-family:Geist;font-weight:400;src:url(${siteUrl}/fonts/geist-sans-400.woff) format("woff")}
@font-face{font-family:Geist;font-weight:600;src:url(${siteUrl}/fonts/geist-sans-600.woff) format("woff")}
@font-face{font-family:"Geist Mono";font-weight:400;src:url(${siteUrl}/fonts/geist-mono-400.woff) format("woff")}
@media (max-width:600px){
.pad{padding-left:24px!important;padding-right:24px!important}
.title{font-size:26px!important}
}
@media (prefers-color-scheme:dark){
.page{background-color:#0A0A0A!important}
.card{background-color:#0E0E0E!important;border-color:#292929!important}
.line{border-color:#292929!important}
.fill{background-color:#171717!important;border-color:#292929!important}
.ink{color:#FAFAF9!important}
.gray{color:#A3A3A3!important}
.prompt{color:#A99AEB!important}
.amber{color:#F5B454!important}
.red{color:#F87171!important}
.button{background-color:#FAFAF9!important;color:#0E0E0E!important}
.logo-light{display:none!important}
.logo-dark{display:block!important}
}`;

const pad: CSSProperties = { paddingLeft: "40px", paddingRight: "40px" };
const line = `1px solid ${LINE}`;

export function EmailLayout({
  title,
  preview,
  footnote,
  children,
}: {
  title: string;
  preview: string;
  /** Why this person gets the email, when it isn't about something that just happened. */
  footnote?: ReactNode;
  children: ReactNode;
}) {
  const siteUrl = getSiteUrl();
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style dangerouslySetInnerHTML={{ __html: css(siteUrl) }} />
      </Head>
      <Preview>{preview}</Preview>
      <Body className="page" style={{ backgroundColor: PAGE, fontFamily: SANS, margin: 0 }}>
        {/* Body puts its style on a cell of its own without the class, so dark mode needs this one. */}
        <Section className="page" style={{ backgroundColor: PAGE, padding: "32px 12px" }}>
          <Container
            className="card"
            style={{
              backgroundColor: "#FFFFFF",
              border: line,
              margin: "0 auto",
              maxWidth: "560px",
            }}
          >
            <Section className="pad line" style={{ ...pad, ...rowStyle, borderTop: "none" }}>
              <Link href={siteUrl} style={{ display: "inline-block" }}>
                <Img
                  className="logo-light"
                  src={`${siteUrl}/relic-logo-dark.png`}
                  alt="Relic"
                  width="36"
                  height="36"
                />
                <Img
                  className="logo-dark"
                  src={`${siteUrl}/relic-logo-light.png`}
                  alt=""
                  width="36"
                  height="36"
                  style={{ display: "none" }}
                />
              </Link>
            </Section>
            <Section className="line" style={{ borderTop: line, padding: "36px 0 16px" }}>
              <Section className="pad" style={pad}>
                <Text className="title ink" style={titleStyle}>
                  {title}
                </Text>
              </Section>
              {children}
            </Section>
            <Section
              className="line"
              style={{
                backgroundImage: `url(${siteUrl}/email-seam.png)`,
                backgroundSize: "8px 22px",
                borderTop: line,
                height: "22px",
                fontSize: "1px",
                lineHeight: "22px",
              }}
            >
              &nbsp;
            </Section>
            <Section
              className="pad line"
              style={{ ...pad, borderTop: line, paddingTop: "20px", paddingBottom: "20px" }}
            >
              {footnote && (
                <Text className="gray" style={{ ...smallStyle, margin: "0 0 8px" }}>
                  {footnote}
                </Text>
              )}
              <Text className="gray" style={smallStyle}>
                Cupola Labs, LLC ·{" "}
                <TextLink href={`mailto:support@withrelic.com`}>support@withrelic.com</TextLink>
              </Text>
            </Section>
          </Container>
        </Section>
      </Body>
    </Html>
  );
}

export function Paragraph({ children }: { children: ReactNode }) {
  return (
    <Section className="pad" style={pad}>
      <Text
        className="gray"
        style={{ color: GRAY, fontSize: "16px", lineHeight: "26px", margin: "0 0 20px" }}
      >
        {children}
      </Text>
    </Section>
  );
}

export function Strong({ children }: { children: ReactNode }) {
  return (
    <span className="ink" style={{ color: INK, fontWeight: 600 }}>
      {children}
    </span>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link className="ink" href={href} style={{ color: INK, textDecoration: "underline" }}>
      {children}
    </Link>
  );
}

export function Code({ children }: { children: ReactNode }) {
  return (
    <span className="ink" style={{ color: INK, fontFamily: MONO, fontSize: "0.92em" }}>
      {children}
    </span>
  );
}

export type Tone = "amber" | "red";
const TONES: Record<Tone, string> = { amber: "#B45309", red: "#B91C1C" };

export type Row = {
  label: ReactNode;
  value: ReactNode;
  /** Amber for a warning, red for something overdue. */
  tone?: Tone;
};

/** Rows between hairlines from edge to edge, as on the website. Empty values leave no row. */
export function Rows({ rows, wideLabel }: { rows: (Row | false)[]; wideLabel?: boolean }) {
  return (
    <Section style={{ margin: "8px 0 24px" }}>
      {rows
        .filter((row) => row !== false)
        .map((row, index, all) => (
          <Section
            key={index}
            className="pad line"
            style={{
              ...pad,
              ...rowStyle,
              paddingTop: "13px",
              paddingBottom: "13px",
              ...(index === all.length - 1 && { borderBottom: line }),
            }}
          >
            <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} border={0}>
              <tbody>
                <tr>
                  <td
                    className={wideLabel ? "ink" : "gray"}
                    width={wideLabel ? undefined : 120}
                    style={{ ...cellStyle, color: wideLabel ? INK : GRAY, paddingRight: "16px" }}
                  >
                    {row.label}
                  </td>
                  <td
                    className={row.tone ?? (wideLabel ? "gray" : "ink")}
                    align={wideLabel ? "right" : "left"}
                    style={{
                      ...cellStyle,
                      color: row.tone ? TONES[row.tone] : wideLabel ? GRAY : INK,
                      ...(wideLabel && { whiteSpace: "nowrap" }),
                    }}
                  >
                    {row.value}
                  </td>
                </tr>
              </tbody>
            </table>
          </Section>
        ))}
    </Section>
  );
}

/** Commands to paste, one per line. Never put text here that another person typed. */
export function Commands({ commands }: { commands: string[] }) {
  return (
    <Section className="pad" style={{ ...pad, paddingBottom: "20px" }}>
      <Section
        className="fill"
        style={{ backgroundColor: "#FAFAFA", border: line, padding: "14px 18px" }}
      >
        {commands.map((command) => (
          <Text
            key={command}
            className="ink"
            style={{
              color: INK,
              fontFamily: MONO,
              fontSize: "13px",
              lineHeight: "24px",
              margin: 0,
              wordBreak: "break-word",
            }}
          >
            <span className="prompt" style={{ color: "#6E56CF" }}>
              ${" "}
            </span>
            {command}
          </Text>
        ))}
      </Section>
    </Section>
  );
}

export function Action({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Section className="pad" style={{ ...pad, paddingBottom: "20px" }}>
      <Button
        className="button"
        href={href}
        style={{
          backgroundColor: INK,
          color: "#FAFAF9",
          fontSize: "15px",
          fontWeight: 600,
          lineHeight: "20px",
          padding: "12px 24px",
          textDecoration: "none",
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

const titleStyle: CSSProperties = {
  color: INK,
  fontSize: "30px",
  fontWeight: 600,
  letterSpacing: "-0.035em",
  lineHeight: "1.2",
  margin: "0 0 16px",
  textWrap: "pretty",
};

const rowStyle: CSSProperties = { borderTop: line, paddingTop: "20px", paddingBottom: "20px" };

const cellStyle: CSSProperties = {
  fontSize: "15px",
  lineHeight: "22px",
  verticalAlign: "top",
  wordBreak: "break-word",
};

const smallStyle: CSSProperties = { color: GRAY, fontSize: "13px", lineHeight: "20px", margin: 0 };
