import {
  Body,
  Button,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Section,
  Text,
} from "@react-email/components";

interface ProtectedEnvironmentOverrideEmailProps {
  userName?: string;
  projectName?: string;
  environmentName?: string;
  folderName?: string;
  requesterName?: string;
  requesterEmail?: string;
  reason?: string;
  expiresAt?: number;
  dashboardUrl?: string;
}

const SITE_URL = process.env.SITE_URL || "https://withrelic.com";

export const ProtectedEnvironmentOverrideEmail = ({
  userName = "there",
  projectName = "a project",
  environmentName = "an environment",
  folderName,
  requesterName = "A project member",
  requesterEmail = "",
  reason = "",
  expiresAt,
  dashboardUrl = `${SITE_URL}/dashboard`,
}: ProtectedEnvironmentOverrideEmailProps) => {
  const location = folderName ? `${environmentName}/${folderName}` : environmentName;
  const until = expiresAt ? new Date(expiresAt).toUTCString() : "a short time";
  return (
    <Html>
      <Head />
      <Body style={main}>
        <Container style={container}>
          <Section style={section}>
            <Img
              src={`${SITE_URL}/relic-logo-dark.png`}
              alt="Relic"
              width="40"
              height="40"
              style={logoImg}
            />
            <Hr style={divider} />
            <Text style={heading}>Break-glass access was used</Text>
            <Text style={paragraph}>Hi {userName},</Text>
            <Text style={paragraph}>
              <strong style={bold}>{requesterName}</strong>
              {requesterEmail ? ` (${requesterEmail})` : ""} used a break-glass override to read the
              protected environment <strong style={bold}>{location}</strong> in{" "}
              <strong style={bold}>{projectName}</strong>.
            </Text>
            <Section style={warningBlock}>
              <Text style={label}>Written reason</Text>
              <Text style={reasonText}>{reason}</Text>
            </Section>
            <Text style={paragraph}>
              This override expires at {until}. It was recorded in the project audit log.
            </Text>
            <Button style={button} href={dashboardUrl}>
              Review audit log
            </Button>
          </Section>
          <Section style={footer}>
            <Text style={footerBrand}>Relic by Cupola</Text>
            <Text style={footerText}>&copy; {new Date().getFullYear()} Cupola Labs, LLC</Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
};

export default ProtectedEnvironmentOverrideEmail;

const main = {
  backgroundColor: "#07050D",
  fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  padding: "40px 0",
};

const container = {
  backgroundColor: "#1a1a1a",
  margin: "0 auto",
  maxWidth: "600px",
  border: "1px solid #2e2e2e",
};

const section = {
  padding: "40px",
};

const logoImg = {
  width: "40px",
  height: "40px",
  marginBottom: "16px",
};

const divider = {
  border: "none",
  borderTop: "1px solid #2e2e2e",
  margin: "0 0 24px 0",
};

const heading = {
  fontSize: "28px",
  fontWeight: "600",
  color: "#fafaf9",
  margin: "0 0 24px 0",
  letterSpacing: "-0.02em",
};

const paragraph = {
  fontSize: "15px",
  lineHeight: "26px",
  color: "#a3a3a3",
  margin: "0 0 16px 0",
};

const bold = {
  color: "#fafaf9",
  fontWeight: "600" as const,
};

const warningBlock = {
  backgroundColor: "#141414",
  border: "1px solid #2e2e2e",
  borderLeftColor: "#f87171",
  borderLeftWidth: "3px",
  padding: "20px",
  marginBottom: "24px",
};

const label = {
  fontSize: "12px",
  letterSpacing: "0.06em",
  textTransform: "uppercase" as const,
  color: "#737373",
  margin: "0 0 6px 0",
};

const reasonText = {
  fontSize: "14px",
  lineHeight: "22px",
  color: "#fafaf9",
  margin: "0",
  whiteSpace: "pre-wrap" as const,
};

const button = {
  backgroundColor: "#fafaf9",
  border: "2px solid #fafaf9",
  borderRadius: "0",
  color: "#07050D",
  fontSize: "14px",
  fontWeight: "600",
  textDecoration: "none",
  textAlign: "center" as const,
  display: "inline-block",
  padding: "14px 28px",
};

const footer = {
  backgroundColor: "#141414",
  borderTop: "1px solid #2e2e2e",
  padding: "24px 40px",
  textAlign: "center" as const,
};

const footerBrand = {
  fontSize: "13px",
  fontWeight: "600",
  letterSpacing: "0.01em",
  color: "#fafaf9",
  opacity: "0.6",
  margin: "0 0 6px",
};

const footerText = {
  fontSize: "12px",
  color: "#525252",
  margin: "0",
};
