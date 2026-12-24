import { formatDate } from "./format.js";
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

interface PlanUpgradedEmailProps {
  userName?: string;
  sharesPerProject?: number;
  trialEndsAt?: number;
  dashboardUrl?: string;
}

const SITE_URL = process.env.SITE_URL || "https://withrelic.com";

export const PlanUpgradedEmail = ({
  userName = "there",
  sharesPerProject = 5,
  trialEndsAt,
  dashboardUrl = `${SITE_URL}/dashboard`,
}: PlanUpgradedEmailProps) => (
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
          <Text style={heading}>Your Pro plan is active</Text>
          <Text style={paragraph}>Hi {userName},</Text>
          <Text style={paragraph}>
            {trialEndsAt
              ? `Your Pro trial has started. It ends on ${formatDate(trialEndsAt)}, and your card is charged then unless you cancel in the billing portal.`
              : "You're now on Relic Pro."}
          </Text>
          <Text style={subheading}>What&apos;s included</Text>
          <Section style={block}>
            <Text style={listItem}>Collaborate on projects with your team</Text>
            <Text style={listItem}>
              5 projects and {sharesPerProject} collaborators per project included
            </Text>
            <Text style={listItem}>Service accounts & OIDC for CI/CD integration</Text>
            <Text style={listItemLast}>Activity logs and audit trail</Text>
          </Section>
          <Section style={infoBlock}>
            <Text style={infoText}>
              Your secrets remain end-to-end encrypted. We never have access to your data.
            </Text>
          </Section>
          <Button style={button} href={dashboardUrl}>
            Go to Dashboard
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

export default PlanUpgradedEmail;

const main = {
  backgroundColor: "#0E0E0E",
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

const subheading = {
  fontSize: "15px",
  lineHeight: "24px",
  color: "#fafaf9",
  margin: "24px 0 16px 0",
  fontWeight: "600",
};

const paragraph = {
  fontSize: "15px",
  lineHeight: "26px",
  color: "#a3a3a3",
  margin: "0 0 16px 0",
};

const block = {
  backgroundColor: "#141414",
  border: "1px solid #2e2e2e",
  padding: "20px",
  marginBottom: "24px",
};

const listItem = {
  fontSize: "14px",
  lineHeight: "24px",
  color: "#a3a3a3",
  margin: "0 0 8px 0",
};

const listItemLast = {
  ...listItem,
  margin: "0",
};

const infoBlock = {
  backgroundColor: "#141414",
  border: "1px solid #2e2e2e",
  padding: "16px",
  marginBottom: "24px",
};

const infoText = {
  fontSize: "13px",
  lineHeight: "22px",
  color: "#737373",
  margin: "0",
};

const button = {
  backgroundColor: "#fafaf9",
  border: "2px solid #fafaf9",
  borderRadius: "0",
  color: "#0E0E0E",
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
