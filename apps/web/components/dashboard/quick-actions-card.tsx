import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { InstallSection } from "@/components/install-section";
import { type MessageKey, Trans } from "@/lib/i18n";
import { AGENTS_PATH } from "@/lib/site";
import { focusRing } from "@/lib/styles";
import { CommandLine, DashboardCard } from "./primitives";

const COMMANDS = [
  { command: "relic init", hint: "dashboard.commands.init" },
  { command: "relic run -e production -- npm start", hint: "dashboard.commands.run" },
  { command: "relic upgrade", hint: "dashboard.commands.upgrade" },
] as const;

function Command({ command, hint }: { command: string; hint: MessageKey }) {
  return (
    <li className="space-y-1">
      <CommandLine command={command} />
      <p className="text-xs leading-5 text-muted-foreground">
        <Trans id={hint} />
      </p>
    </li>
  );
}

export function QuickActionsCard() {
  return (
    <DashboardCard
      title={<Trans id="dashboard.commands.title" />}
      action={
        <Link
          href={AGENTS_PATH}
          className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/70 hover:text-foreground ${focusRing}`}
        >
          <Trans id="dashboard.commands.connect" />{" "}
          <ArrowRight aria-hidden="true" className="size-4 rtl:-scale-x-100" />
        </Link>
      }
      description={
        <Trans
          id="dashboard.commands.description"
          values={{
            command: (
              <code dir="ltr" className="font-mono text-foreground">
                relic
              </code>
            ),
          }}
        />
      }
      bodyClassName="grid grid-cols-1 divide-y divide-border p-0 sm:p-0 md:grid-cols-2 md:divide-x md:divide-y-0"
    >
      <div className="min-w-0 space-y-3 p-5 sm:p-6">
        <h3 className="text-sm font-medium">
          <Trans id="dashboard.commands.install" />
        </h3>
        <InstallSection showWrapper={false} compact />
        <ul>
          <Command command="relic login" hint="dashboard.commands.login" />
        </ul>
      </div>

      <div className="min-w-0 space-y-3 p-5 sm:p-6">
        <h3 className="text-sm font-medium">
          <Trans id="dashboard.commands.common" />
        </h3>
        <ul className="space-y-3">
          {COMMANDS.map(({ command, hint }) => (
            <Command key={command} command={command} hint={hint} />
          ))}
        </ul>
      </div>
    </DashboardCard>
  );
}
