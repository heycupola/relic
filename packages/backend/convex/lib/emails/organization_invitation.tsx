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

interface OrganizationInvitationEmailProps {
  inviterName?: string;
  organizationName?: string;
  inviteUrl?: string;
}

const SITE_URL = process.env.SITE_URL || "https://withrelic.com";
const MAX_NAME_LENGTH = 64;

/** The sender chose these names, so keep one from filling the email or reading as a link. */
function plainName(name: string): string {
  const text = name.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/:\/\/|www\./gi, " ");
  return text.length > MAX_NAME_LENGTH ? `${text.slice(0, MAX_NAME_LENGTH)}...` : text;
}

export const OrganizationInvitationEmail = ({
  inviterName = "Someone",
  organizationName = "an organization",
  inviteUrl = `${SITE_URL}/dashboard`,
}: OrganizationInvitationEmailProps) => (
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
          <Text style={heading}>Join an organization on Relic</Text>
          <Text style={paragraph}>
            <strong style={bold}>{plainName(inviterName)}</strong> invited you to{" "}
            <strong style={bold}>{plainName(organizationName)}</strong>. Relic is where the
            organization keeps its API keys and passwords.
          </Text>
          <Button style={button} href={inviteUrl}>
            View invitation
          </Button>
          <Section style={infoBlock}>
            <Text style={infoText}>
              Sign in with this email address to accept. The invitation expires in 7 days. If you
              don&apos;t know the sender, ignore this email.
            </Text>
          </Section>
        </Section>
        <Section style={footer}>
          <Text style={footerBrand}>Relic by Cupola</Text>
          <Text style={footerText}>&copy; {new Date().getFullYear()} Cupola Labs, LLC</Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

export default OrganizationInvitationEmail;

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

const infoBlock = {
  backgroundColor: "#141414",
  border: "1px solid #2e2e2e",
  padding: "16px",
  marginTop: "24px",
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
