import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { getLegalMetadata } from "@/lib/content-seo";

const slug = "terms-of-service";
export const metadata = getLegalMetadata(slug);

const sections = [
  {
    title: "Acceptance of Terms",
    content: (
      <>
        <p>
          By accessing or using Relic, you agree to be bound by these Terms of Service
          (&ldquo;Terms&rdquo;). If you do not agree to these Terms, you may not access or use the
          Service.
        </p>
        <p>
          These Terms constitute a legally binding agreement between you and Cupola Labs, LLC
          (&ldquo;Cupola Labs,&rdquo; &ldquo;we,&rdquo; &ldquo;us,&rdquo; or &ldquo;our&rdquo;)
          regarding your use of Relic, a zero-knowledge secrets management platform, and all related
          services, tools, and interfaces (collectively, the &ldquo;Service&rdquo;). Relic is a
          product developed and operated by Cupola Labs, LLC.
        </p>
        <p>
          By creating an account or otherwise using the Service, you confirm that you have read,
          understood, and agree to be bound by these Terms, as well as our{" "}
          <Link href="/privacy-policy">Privacy Policy</Link>, which is incorporated herein by
          reference.
        </p>
      </>
    ),
  },
  {
    title: "Description of Service",
    content: (
      <>
        <p>
          Relic is a zero-knowledge secrets management platform that encrypts and stores secrets on
          your behalf. All encryption and decryption occurs on your device. The Service includes,
          but is not limited to:
        </p>
        <ul>
          <li>Client-side encryption and decryption of secrets using AES-256-GCM</li>
          <li>Command Line Interface (CLI) for terminal-based secrets management</li>
          <li>Terminal User Interface (TUI) for interactive visual management</li>
          <li>Software Development Kits (SDKs) for programmatic access</li>
          <li>Web dashboard for account and project management</li>
          <li>Project organization across environments and folders</li>
          <li>Secure project sharing between authorized users</li>
          <li>API key management for programmatic access</li>
        </ul>
        <p>
          We reserve the right to modify, suspend, or discontinue any aspect of the Service at any
          time, with or without notice.
        </p>
      </>
    ),
  },
  {
    title: "User Accounts",
    content: (
      <>
        <div>
          <h3>Eligibility</h3>
          <ul>
            <li>You must be at least 18 years old to use the Service</li>
            <li>You must provide accurate and complete information when creating an account</li>
            <li>One individual may not maintain more than one account</li>
          </ul>
        </div>

        <div>
          <h3>Account Security</h3>
          <ul>
            <li>You are responsible for all activity that occurs under your account</li>
            <li>
              You are solely responsible for maintaining the security of your encryption keys and
              master password
            </li>
            <li>You must notify us immediately of any unauthorized access to your account</li>
            <li>
              We are not liable for any loss arising from your failure to secure your account,
              encryption keys, or master password
            </li>
            <li>
              Loss of your encryption keys or master password may result in permanent, irrecoverable
              loss of access to your encrypted data. We cannot recover this data for you.
            </li>
          </ul>
        </div>
      </>
    ),
  },
  {
    title: "Acceptable Use",
    content: (
      <>
        <p>You agree not to:</p>
        <ul>
          <li>Use the Service for any illegal or unauthorized purpose</li>
          <li>Violate any applicable laws or regulations</li>
          <li>
            Attempt to gain unauthorized access to the Service or its underlying infrastructure
          </li>
          <li>Interfere with or disrupt the integrity or performance of the Service</li>
          <li>Reverse engineer, decompile, or disassemble any portion of the Service</li>
          <li>
            Use the Service to store, transmit, or manage content that violates applicable laws
          </li>
          <li>Circumvent usage limits, access controls, or security mechanisms</li>
          <li>
            Resell, sublicense, or redistribute access to the Service without written authorization
          </li>
          <li>Use automated means to access the Service in a manner that exceeds reasonable use</li>
        </ul>
      </>
    ),
  },
  {
    title: "Payment Terms",
    content: (
      <>
        <div>
          <h3>Subscription Plans</h3>
          <ul>
            <li>The Service is offered through paid subscription plans</li>
            <li>
              A new Pro or Team subscription may start with a 7-day trial. The trial requires a
              payment method and becomes a paid subscription when it ends, unless you cancel before
              then
            </li>
            <li>
              Without an active plan, you can still read, export, and delete your data, but you
              cannot add or change it
            </li>
            <li>
              Paid subscriptions are billed in advance, every month or every year depending on the
              billing period you choose, and renew until you cancel
            </li>
            <li>
              We may change our pricing with 30 days&apos; advance notice; continued use after the
              effective date constitutes acceptance of the new pricing
            </li>
          </ul>
        </div>

        <div>
          <h3>Refund Policy</h3>
          <ul>
            <li>All fees are non-refundable</li>
            <li>
              Refunds may be considered solely at the discretion of Cupola Labs, LLC in cases of
              material service failures directly caused by us, such as prolonged outages or critical
              defects resulting in verified data loss
            </li>
            <li>
              Dissatisfaction with the Service, failure to use the Service, or changes in your
              business needs do not qualify for a refund
            </li>
          </ul>
        </div>

        <div>
          <h3>Cancellation</h3>
          <ul>
            <li>You may cancel your subscription at any time</li>
            <li>
              Upon cancellation, you retain access until the end of your current billing period
            </li>
            <li>
              No partial refunds or credits are issued for unused time within a billing period
            </li>
          </ul>
        </div>
      </>
    ),
  },
  {
    title: "Intellectual Property",
    content: (
      <>
        <ul>
          <li>
            The Service, including its design, features, documentation, and branding, is owned by
            Cupola Labs, LLC and protected by applicable intellectual property laws
          </li>
          <li>
            Relic is open-source software; usage of the source code is subject to the applicable
            open-source license
          </li>
          <li>
            Your data remains yours. We claim no ownership over your secrets, content, or any data
            you store through the Service
          </li>
          <li>
            You grant us a limited, non-exclusive license to store and transmit your encrypted data
            solely as necessary to provide the Service
          </li>
          <li>
            If you provide feedback, suggestions, or ideas about the Service, you grant us a
            perpetual, worldwide, royalty-free license to use and incorporate such feedback without
            compensation or attribution
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "Disclaimer of Warranties",
    content: (
      <>
        <p className="font-medium uppercase">
          The Service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without
          warranties of any kind, whether express or implied, including but not limited to implied
          warranties of merchantability, fitness for a particular purpose, and non-infringement.
        </p>
        <p>We do not warrant that:</p>
        <ul>
          <li>The Service will be uninterrupted, secure, or error-free</li>
          <li>Defects will be corrected within any particular timeframe</li>
          <li>The Service will meet your specific requirements</li>
          <li>Your encrypted data will be recoverable if you lose your encryption keys</li>
        </ul>
        <p className="font-medium uppercase">
          You are solely responsible for maintaining backups of your encryption keys and master
          password. We cannot recover encrypted data on your behalf.
        </p>
      </>
    ),
  },
  {
    title: "Limitation of Liability",
    content: (
      <>
        <p className="font-medium uppercase">
          To the maximum extent permitted by applicable law, Cupola Labs, LLC shall not be liable
          for any indirect, incidental, special, consequential, or punitive damages, including but
          not limited to loss of profits, data, use, or goodwill, arising out of or related to your
          use of the Service.
        </p>
        <p>
          Our total aggregate liability shall not exceed the greater of (a) the total amounts paid
          by you to us in the twelve (12) months preceding the claim, or (b) one hundred dollars
          ($100).
        </p>
        <p>These limitations apply to:</p>
        <ul>
          <li>Loss of access to encrypted data</li>
          <li>Service interruptions or downtime</li>
          <li>Unauthorized access to your account</li>
          <li>Third-party service outages or changes</li>
          <li>Any other matter related to the Service</li>
        </ul>
        <p>
          Some jurisdictions do not permit the exclusion of certain warranties or limitation of
          liability. In such jurisdictions, our liability is limited to the fullest extent permitted
          by law.
        </p>
      </>
    ),
  },
  {
    title: "Indemnification",
    content: (
      <>
        <p>
          You agree to indemnify, defend, and hold harmless Cupola Labs, LLC and its officers,
          directors, employees, and agents from and against any claims, damages, losses,
          liabilities, and expenses (including reasonable attorneys&apos; fees) arising out of or
          related to:
        </p>
        <ul>
          <li>Your use of the Service</li>
          <li>Your violation of these Terms</li>
          <li>Your violation of any applicable law or third-party rights</li>
          <li>Data or content stored or managed through your use of the Service</li>
        </ul>
      </>
    ),
  },
  {
    title: "Termination",
    content: (
      <>
        <div>
          <h3>Termination by You</h3>
          <ul>
            <li>You may terminate your account at any time</li>
            <li>
              We recommend exporting your data before termination, as we cannot recover it afterward
            </li>
          </ul>
        </div>

        <div>
          <h3>Termination by Us</h3>
          <ul>
            <li>We may suspend or terminate your account for violation of these Terms</li>
            <li>We may discontinue the Service with reasonable advance notice</li>
          </ul>
        </div>

        <div>
          <h3>Effect of Termination</h3>
          <ul>
            <li>
              Upon termination, all rights and licenses granted to you under these Terms cease
              immediately
            </li>
            <li>You lose access to the Service and your stored encrypted data</li>
            <li>
              Provisions that by their nature should survive termination will survive, including
              intellectual property rights, disclaimers, limitation of liability, and
              indemnification
            </li>
          </ul>
        </div>
      </>
    ),
  },
  {
    title: "Changes to Terms",
    content: (
      <>
        <p>
          We reserve the right to modify these Terms at any time. When we make material changes, we
          will update the &ldquo;Last updated&rdquo; date at the top of this page and may notify you
          via email or through the Service. Your continued use of the Service following any changes
          constitutes acceptance of the revised Terms. If you do not agree, you must discontinue use
          of the Service.
        </p>
      </>
    ),
  },
  {
    title: "Governing Law",
    content: (
      <>
        <p>
          These Terms are governed by and construed in accordance with the laws of the State of
          Delaware, United States, without regard to its conflict of law provisions.
        </p>
      </>
    ),
  },
  {
    title: "Dispute Resolution",
    content: (
      <>
        <p>
          Any dispute arising from or relating to these Terms or the Service shall be resolved
          through binding arbitration in accordance with the rules of the American Arbitration
          Association, conducted in the State of Delaware. Either party may seek injunctive or other
          equitable relief in any court of competent jurisdiction.
        </p>
        <p>
          You agree to waive any right to participate in a class action lawsuit or class-wide
          arbitration against Cupola Labs, LLC.
        </p>
      </>
    ),
  },
  {
    title: "General Provisions",
    content: (
      <>
        <ul>
          <li>
            <span>Entire Agreement:</span> These Terms, together with the Privacy Policy and Data
            Processing Agreement, constitute the entire agreement between you and Cupola Labs, LLC
            regarding the Service
          </li>
          <li>
            <span>Severability:</span> If any provision is found to be unenforceable, the remaining
            provisions remain in full force and effect
          </li>
          <li>
            <span>Waiver:</span> Our failure to enforce any provision does not constitute a waiver
            of that provision
          </li>
          <li>
            <span>Assignment:</span> You may not assign or transfer your rights under these Terms
            without our prior written consent. We may assign our rights without restriction
          </li>
          <li>
            <span>Force Majeure:</span> We are not liable for failures or delays caused by
            circumstances beyond our reasonable control
          </li>
          <li>
            <span>Notices:</span> We may send notices to you via the email associated with your
            account or through the Service
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "Contact",
    content: (
      <>
        <p>
          For questions about these Terms, please contact us at{" "}
          <a href="mailto:support@withrelic.com">support@withrelic.com</a>.
        </p>
        <p>
          See also our <Link href="/privacy-policy">Privacy Policy</Link> and{" "}
          <Link href="/dpa">Data Processing Agreement</Link>.
        </p>
      </>
    ),
  },
];

export default function TermsOfServicePage() {
  return <LegalPage slug={slug} sections={sections}></LegalPage>;
}
