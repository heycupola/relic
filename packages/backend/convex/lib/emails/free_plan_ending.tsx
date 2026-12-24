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
import { formatDate } from "./format.js";

interface FreePlanEndingEmailProps {
  userName?: string;
  endsAt?: number;
  priceUsd?: number;
  yearlyPriceUsd?: number;
  trialDays?: number;
  upgradeUrl?: string;
}

const SITE_URL = process.env.SITE_URL || "https://withrelic.com";

export const FreePlanEndingEmail = ({
  userName = "there",
  endsAt = 0,
  priceUsd = 12,
  yearlyPriceUsd = 120,
  trialDays = 7,
  upgradeUrl = `${SITE_URL}/dashboard?action=upgrade`,
}: FreePlanEndingEmailProps) => (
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
          <Text style={heading}>The Free plan is ending</Text>
          <Text style={paragraph}>Hi {userName},</Text>
          <Text style={paragraph}>
            Relic is a small, self-funded product, and we can no longer offer a Free plan. Yours
            ends on {formatDate(endsAt)}. Nothing changes until then.
          </Text>
          <Section style={cautionBlock}>
            <Text style={cautionText}>
              After that date your account is read-only. You can still see and export your secrets,
              but you can&apos;t add or change them without a plan.
            </Text>
          </Section>
          <Text style={subheading}>Your options</Text>
          <Section style={block}>
            <Text style={listItem}>
              Move to Pro for ${priceUsd} a month or ${yearlyPriceUsd} a year. If you never had Pro,
              the first {trialDays} days are free. The trial asks for a card and continues as a paid
              plan unless you cancel.
            </Text>
            <Text style={listItem}>Export your secrets with relic export and use another tool</Text>
            <Text style={listItemLast}>
              Do nothing. We won&apos;t charge you, and we keep your encrypted data.
            </Text>
          </Section>
          <Text style={paragraph}>
            Projects that other people share with you stay available at no cost.
          </Text>
          <Button style={button} href={upgradeUrl}>
            See Pro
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

export default FreePlanEndingEmail;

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

const cautionBlock = {
  backgroundColor: "#141414",
  border: "1px solid #2e2e2e",
  borderLeftColor: "#fbbf24",
  borderLeftWidth: "3px",
  padding: "20px",
  marginBottom: "24px",
};

const cautionText = {
  fontSize: "14px",
  lineHeight: "22px",
  color: "#a3a3a3",
  margin: "0",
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
