import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { getLegalMetadata } from "@/lib/content-seo";

const slug = "privacy-policy";
export const metadata = getLegalMetadata(slug);

const sections = [
  {
    title: "Information We Collect",
    content: (
      <>
        <div>
          <h3>Account Information</h3>
          <p>
            When you create an account using Google or GitHub OAuth, we receive your email address,
            name, and basic profile information as provided by the OAuth provider. We do not create
            or store passwords.
          </p>
        </div>

        <div>
          <h3>Encrypted Data</h3>
          <p>
            Secret values are encrypted on your device using AES-256-GCM with keys derived via
            Argon2id before transmission. We store only the encrypted ciphertext and cannot decrypt
            your secret values. We also store project metadata such as project names, environment
            names, folder names, and secret key identifiers. Encryption keys are derived from your
            master password and are never transmitted to our servers.
          </p>
        </div>

        <div>
          <h3>Key Usage Records</h3>
          <p>
            For each project, we record which secret key names each app was given on which day. An
            app is identified by its repository name, the name of the device, a random identifier of
            the Relic installation, and the account or service account used. We do not record secret
            values, commands, arguments, file paths, or output. People with access to the project
            can see these records. An organization&apos;s owners and admins, or the owner of a
            personal project, can turn recording off and delete the records.
          </p>
        </div>

        <div>
          <h3>Usage Analytics</h3>
          <p>
            We use PostHog to collect anonymized product analytics including feature usage patterns,
            page views, and error events. Analytics data does not include your secret values or
            encryption keys.
          </p>
        </div>

        <div>
          <h3>Billing Information</h3>
          <p>
            Payment processing is handled by Stripe through our billing provider Autumn. We do not
            store credit card details on our servers. We retain subscription status and billing
            history for account management purposes.
          </p>
        </div>
      </>
    ),
  },
  {
    title: "How We Use Your Information",
    content: (
      <>
        <ul>
          <li>Provide, maintain, and improve the Service</li>
          <li>Authenticate your identity and manage your account</li>
          <li>Process payments and manage subscriptions</li>
          <li>Store and transmit your encrypted data as necessary to operate the Service</li>
          <li>Analyze anonymized usage patterns to improve the product</li>
          <li>Communicate with you about your account or changes to the Service</li>
          <li>Enforce our Terms of Service and protect against misuse</li>
        </ul>
      </>
    ),
  },
  {
    title: "Legal Basis for Processing (GDPR)",
    content: (
      <>
        <p>
          If you are located in the European Economic Area (EEA), United Kingdom, or Switzerland, we
          process your personal data under the following legal bases:
        </p>
        <ul>
          <li>
            <span>Contract performance:</span> Account information, encrypted data storage, and
            service operation are necessary to provide you with the Service
          </li>
          <li>
            <span>Consent:</span> Analytics cookies (PostHog) are only set for EU/EEA users after
            explicit consent via our cookie banner
          </li>
          <li>
            <span>Legitimate interest:</span> Security audit logs and fraud prevention, service
            improvement based on anonymized CLI/TUI telemetry (which can be opted out of via{" "}
            <code>relic telemetry disable</code>)
          </li>
          <li>
            <span>Legal obligation:</span> Retaining billing records as required by applicable tax
            and financial regulations
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "Third-Party Services",
    content: (
      <>
        <p>
          Relic relies on the following third-party services, each receiving only the minimum data
          necessary for its function:
        </p>
        <ul>
          <li>
            <span>Convex:</span> Backend infrastructure and encrypted data storage (United States)
          </li>
          <li>
            <span>Google OAuth:</span> Account authentication
          </li>
          <li>
            <span>GitHub OAuth:</span> Account authentication
          </li>
          <li>
            <span>PostHog:</span> Anonymized product analytics
          </li>
          <li>
            <span>Autumn / Stripe:</span> Payment processing and subscription management
          </li>
          <li>
            <span>Resend:</span> Transactional email delivery
          </li>
          <li>
            <span>Cloudflare:</span> CDN, DNS, and web application hosting (Global)
          </li>
        </ul>
        <p>
          We do not sell, rent, or share your personal information with third parties for
          advertising or marketing purposes.
        </p>
      </>
    ),
  },
  {
    title: "Data Storage and Security",
    content: (
      <>
        <ul>
          <li>All data is stored on Convex infrastructure located in the United States</li>
          <li>Secret values are encrypted client-side before transmission using AES-256-GCM</li>
          <li>Encryption keys are derived using Argon2id and never leave your device</li>
          <li>All network communication is encrypted in transit via TLS</li>
          <li>
            We maintain audit logs of actions performed on your projects for security purposes
          </li>
          <li>OAuth authentication is handled through industry-standard protocols</li>
        </ul>
      </>
    ),
  },
  {
    title: "Your Rights",
    content: (
      <>
        <p>You have the right to:</p>
        <ul>
          <li>Access your data through the CLI, TUI, or web dashboard</li>
          <li>Export your secrets in multiple formats</li>
          <li>
            Delete your account and all associated data from your dashboard (Account &gt; Danger
            zone &gt; Delete account)
          </li>
          <li>
            Revoke OAuth connections through your Google or GitHub account settings at any time
          </li>
          <li>
            Request information about what data we hold about you by contacting us at{" "}
            <a href="mailto:support@withrelic.com">support@withrelic.com</a>
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "gdpr",
    title: "Additional Rights for EU/EEA Residents (GDPR)",
    content: (
      <>
        <p>
          If you are located in the European Economic Area, United Kingdom, or Switzerland, you have
          the following additional rights under the General Data Protection Regulation (GDPR):
        </p>
        <ul>
          <li>
            <span>Right to rectification:</span> Request correction of inaccurate personal data
          </li>
          <li>
            <span>Right to erasure:</span> Request deletion of your personal data (available via the
            dashboard or by contacting us)
          </li>
          <li>
            <span>Right to data portability:</span> Receive your data in a structured,
            machine-readable format (available via the CLI export feature)
          </li>
          <li>
            <span>Right to restrict processing:</span> Request that we limit the processing of your
            personal data
          </li>
          <li>
            <span>Right to object:</span> Object to processing of your personal data based on
            legitimate interest
          </li>
          <li>
            <span>Right to withdraw consent:</span> Withdraw consent for analytics cookies at any
            time by clearing your browser storage or rejecting cookies when prompted
          </li>
          <li>
            <span>Right to lodge a complaint:</span> File a complaint with your local data
            protection authority
          </li>
        </ul>
        <p>
          To exercise any of these rights, contact us at{" "}
          <a href="mailto:support@withrelic.com">support@withrelic.com</a>. We will respond within
          30 days.
        </p>
      </>
    ),
  },
  {
    title: "International Data Transfers",
    content: (
      <>
        <p>
          Your data is stored on Convex infrastructure located in the United States. If you are
          located outside the United States, your data will be transferred to and processed in the
          United States. We rely on Standard Contractual Clauses (SCCs) and other appropriate
          safeguards as required by applicable data protection laws to ensure your data is protected
          during transfer. Our third-party processors (Convex, PostHog, Stripe, Autumn, Resend, and
          Cloudflare) each maintain their own data processing agreements and transfer mechanisms in
          compliance with GDPR requirements.
        </p>
      </>
    ),
  },
  {
    title: "Data Retention",
    content: (
      <>
        <ul>
          <li>Your account data is retained while your account is active</li>
          <li>
            Upon account deletion, your personal data (email, name, profile), encrypted secrets,
            projects, API keys, and collaborator shares are permanently deleted
          </li>
          <li>
            Audit logs are anonymized upon account deletion (your user ID is replaced with an
            anonymous identifier) and may be retained for a reasonable period for security and
            compliance purposes
          </li>
          <li>
            Daily key usage records are deleted after 90 days. The entry of an app, with the day on
            which it last read each key, is deleted 400 days after its last read, or for a deploy
            platform after it is retired
          </li>
          <li>
            A minimal anonymous record of account deletion is retained for legal purposes (deletion
            date, plan status, deletion counts, with no personal information)
          </li>
          <li>
            Billing records held by Stripe are subject to Stripe&apos;s own retention policies and
            applicable tax regulations
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "Cookies",
    content: (
      <>
        <p>We use the following types of cookies:</p>
        <ul>
          <li>
            <span>Essential cookies:</span> Authentication, session management, and geo-detection
            for consent compliance. These are strictly necessary and do not require consent.
          </li>
          <li>
            <span>Analytics cookies:</span> PostHog product analytics. For EU/EEA users, these are
            only set after explicit consent via our cookie banner. For users outside the EU/EEA,
            these are set by default.
          </li>
        </ul>
        <p>We do not use advertising, marketing, or cross-site tracking cookies.</p>
      </>
    ),
  },
  {
    id: "ccpa",
    title: "California Privacy Rights (CCPA)",
    content: (
      <>
        <p>
          If you are a California resident, the California Consumer Privacy Act (CCPA) provides you
          with additional rights regarding your personal information:
        </p>
        <ul>
          <li>
            <span>Right to know:</span> You may request details about the categories and specific
            pieces of personal information we have collected about you
          </li>
          <li>
            <span>Right to delete:</span> You may request deletion of your personal information
            (available via the dashboard or by contacting us)
          </li>
          <li>
            <span>Right to opt-out of sale:</span> We do not sell your personal information to third
            parties. We never have and never will.
          </li>
          <li>
            <span>Right to non-discrimination:</span> We will not discriminate against you for
            exercising any of your CCPA rights
          </li>
        </ul>
        <p>
          To exercise your rights, delete your account from the dashboard or contact us at{" "}
          <a href="mailto:support@withrelic.com">support@withrelic.com</a>. We will respond within
          45 days as required by the CCPA.
        </p>
      </>
    ),
  },
  {
    title: "Children's Privacy",
    content: (
      <>
        <p>
          Relic is not intended for use by individuals under the age of 18. We do not knowingly
          collect personal information from anyone under 18. If we become aware that we have
          collected information from someone under 18, we will take steps to delete that information
          promptly.
        </p>
      </>
    ),
  },
  {
    title: "Changes to This Policy",
    content: (
      <>
        <p>
          We may update this Privacy Policy from time to time. We will notify you of material
          changes by updating the &ldquo;Last updated&rdquo; date at the top of this page. For
          significant changes, we may provide additional notice through email or the Service.
        </p>
      </>
    ),
  },
  {
    title: "Contact",
    content: (
      <>
        <p>
          For privacy-related questions or concerns, please contact us at{" "}
          <a href="mailto:support@withrelic.com">support@withrelic.com</a>.
        </p>
        <p>
          See also our <Link href="/terms-of-service">Terms of Service</Link> and{" "}
          <Link href="/dpa">Data Processing Agreement</Link>.
        </p>
      </>
    ),
  },
];

export default function PrivacyPolicyPage() {
  return (
    <LegalPage slug={slug} sections={sections}>
      <p>
        Relic is an end-to-end encrypted, zero-knowledge secrets management platform operated by
        Cupola Labs, LLC. Our architecture is built so that your secrets are encrypted on your
        device before they ever reach our servers. We cannot access, read, or decrypt your secret
        values. This Privacy Policy explains what information we collect, how we use it, and your
        rights regarding your data.
      </p>
    </LegalPage>
  );
}
