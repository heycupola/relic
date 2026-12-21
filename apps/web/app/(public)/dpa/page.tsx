import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { getLegalMetadata } from "@/lib/content-seo";

const slug = "dpa";
export const metadata = getLegalMetadata(slug);

const sections = [
  {
    title: "1. Definitions",
    content: (
      <>
        <ul>
          <li>
            <span>Personal Data:</span> any information relating to an identified or identifiable
            natural person, as defined under applicable Data Protection Laws
          </li>
          <li>
            <span>Processing:</span> any operation performed on Personal Data, including collection,
            storage, use, disclosure, and deletion
          </li>
          <li>
            <span>Data Protection Laws:</span> all applicable laws relating to the processing of
            Personal Data, including GDPR, UK GDPR, and CCPA
          </li>
          <li>
            <span>Sub-processor:</span> any third party engaged by us to process Personal Data on
            your behalf
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "2. Scope and Purpose of Processing",
    content: (
      <>
        <p>
          We process Personal Data solely for the purpose of providing the Service to you. The
          nature of processing includes:
        </p>
        <ul>
          <li>Account authentication and session management</li>
          <li>
            Storage and transmission of encrypted data (secret values are encrypted client-side
            using AES-256-GCM before reaching our servers, so we cannot access or decrypt them)
          </li>
          <li>Subscription and billing management</li>
          <li>
            Anonymized product analytics (only with consent for EU/EEA users, opt-out available for
            CLI/TUI)
          </li>
        </ul>
        <div>
          <h3>Categories of Personal Data</h3>
          <ul>
            <li>Name, email address, and profile image (from OAuth providers)</li>
            <li>Subscription and billing status</li>
            <li>Usage and audit log data</li>
            <li>IP address (for analytics and security, where applicable)</li>
          </ul>
        </div>
        <div>
          <h3>Categories of Data Subjects</h3>
          <ul>
            <li>Users of the Service (account holders)</li>
            <li>Collaborators invited by account holders</li>
          </ul>
        </div>
      </>
    ),
  },
  {
    title: "3. Obligations of the Processor",
    content: (
      <>
        <p>We shall:</p>
        <ul>
          <li>
            Process Personal Data only on your documented instructions, unless required by law
          </li>
          <li>
            Ensure that persons authorized to process Personal Data are bound by confidentiality
            obligations
          </li>
          <li>
            Implement appropriate technical and organizational security measures, including
            client-side encryption (AES-256-GCM + Argon2id), TLS in transit, and access controls
          </li>
          <li>
            Not engage another processor without your prior authorization (see Sub-processors below)
          </li>
          <li>
            Assist you in responding to data subject requests (access, rectification, erasure,
            portability, restriction, and objection)
          </li>
          <li>
            Assist you in ensuring compliance with breach notification obligations under applicable
            law
          </li>
          <li>
            Delete or return all Personal Data upon termination of the Service, at your choice,
            unless retention is required by law
          </li>
          <li>
            Make available all information necessary to demonstrate compliance and allow for audits
            upon reasonable request
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "4. Sub-processors",
    content: (
      <>
        <p>
          You authorize us to engage the following sub-processors. We will notify you of any changes
          to sub-processors and provide you the opportunity to object.
        </p>
        <div
          className="max-w-full overflow-x-auto"
          role="region"
          aria-label="Sub-processors"
          tabIndex={0}
        >
          <table className="w-full min-w-0">
            <thead>
              <tr>
                <th>Sub-processor</th>
                <th>Purpose</th>
                <th>Location</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Convex</td>
                <td>Backend infrastructure, encrypted data storage</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>PostHog</td>
                <td>Anonymized product analytics</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>Stripe</td>
                <td>Payment processing</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>Autumn</td>
                <td>Billing and subscription management</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>Resend</td>
                <td>Transactional email delivery</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>Cloudflare</td>
                <td>CDN, DNS, web application hosting</td>
                <td>Global</td>
              </tr>
            </tbody>
          </table>
        </div>
      </>
    ),
  },
  {
    title: "5. International Data Transfers",
    content: (
      <>
        <p>
          Where Personal Data is transferred outside the EEA, UK, or Switzerland, we ensure that
          appropriate transfer mechanisms are in place, including Standard Contractual Clauses
          (SCCs) as approved by the European Commission, or other lawful transfer mechanisms under
          applicable Data Protection Laws.
        </p>
      </>
    ),
  },
  {
    title: "6. Security Measures",
    content: (
      <>
        <p>
          We implement the following technical and organizational measures to protect Personal Data:
        </p>
        <ul>
          <li>
            End-to-end encrypted (zero-knowledge) architecture: secret values are encrypted
            on-device using AES-256-GCM with keys derived via Argon2id before transmission
          </li>
          <li>Encryption keys never leave the user&apos;s device</li>
          <li>TLS encryption for all data in transit</li>
          <li>OAuth-based authentication via industry-standard providers</li>
          <li>Rate limiting and abuse prevention</li>
          <li>Audit logging of all data operations</li>
          <li>Role-based access with cryptographic key isolation per project</li>
        </ul>
      </>
    ),
  },
  {
    title: "7. Data Breach Notification",
    content: (
      <>
        <p>
          In the event of a Personal Data breach, we will notify you without undue delay and no
          later than 72 hours after becoming aware of the breach. The notification will include the
          nature of the breach, the categories and approximate number of data subjects affected, the
          likely consequences, and the measures taken or proposed to address the breach.
        </p>
      </>
    ),
  },
  {
    title: "8. Data Subject Requests",
    content: (
      <>
        <p>
          We will assist you in fulfilling data subject requests under applicable Data Protection
          Laws. Users can exercise the following rights directly through the Service:
        </p>
        <ul>
          <li>
            <span>Access and portability:</span> Export data via the CLI, TUI, or web dashboard
          </li>
          <li>
            <span>Erasure:</span> Delete account and all associated data from the dashboard
          </li>
          <li>
            <span>Objection to analytics:</span> Reject cookies via the consent banner (EU/EEA) or
            disable CLI/TUI telemetry
          </li>
        </ul>
        <p>
          For requests that cannot be handled self-service, contact us at{" "}
          <a href="mailto:support@withrelic.com">support@withrelic.com</a>.
        </p>
      </>
    ),
  },
  {
    title: "9. Term and Termination",
    content: (
      <>
        <p>
          This DPA remains in effect for the duration of our processing of Personal Data on your
          behalf. Upon termination of the Service agreement, we will delete all Personal Data in
          accordance with our <Link href="/privacy-policy">Privacy Policy</Link> unless retention is
          required by applicable law.
        </p>
      </>
    ),
  },
  {
    title: "10. Contact",
    content: (
      <>
        <p>
          For questions about this DPA or to exercise any rights, contact us at{" "}
          <a href="mailto:support@withrelic.com">support@withrelic.com</a>.
        </p>
        <p>
          See also our <Link href="/privacy-policy">Privacy Policy</Link> and{" "}
          <Link href="/terms-of-service">Terms of Service</Link>.
        </p>
      </>
    ),
  },
];

export default function DpaPage() {
  return (
    <LegalPage slug={slug} sections={sections}>
      <p>
        This Data Processing Agreement (&ldquo;DPA&rdquo;) forms part of the agreement between
        Cupola Labs, LLC (&ldquo;Processor&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;) and the
        entity or individual agreeing to these terms (&ldquo;Controller&rdquo;, &ldquo;you&rdquo;)
        for the use of Relic (&ldquo;Service&rdquo;). This DPA applies where and to the extent that
        we process Personal Data on your behalf in the course of providing the Service, and such
        processing is subject to applicable Data Protection Laws including the EU General Data
        Protection Regulation (GDPR), UK GDPR, and the California Consumer Privacy Act (CCPA).
      </p>
    </LegalPage>
  );
}
