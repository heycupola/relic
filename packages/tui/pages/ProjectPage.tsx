/** @jsxImportSource @opentui/react */
import { trackEvent } from "@repo/logger";
import { useEffect } from "react";
import { ProjectScreen } from "../components/project/ProjectScreen";
import { useUser } from "../context";
import { useProjectPage } from "../hooks/useProjectPage";
import { useProUpgradeNotice } from "../hooks/useProUpgradeNotice";
import { useSessionUnlock } from "../hooks/useSessionUnlock";
import { useRouter } from "../router";
import type { ProjectStatus } from "../types/models";

interface ProjectPageProps {
  projectId: string;
  projectName: string;
  projectStatus: ProjectStatus;
}

/** A project: its data, the account and the way back, handed to the screen that draws them. */
export function ProjectPage({ projectId, projectName, projectStatus }: ProjectPageProps) {
  useEffect(() => {
    trackEvent("tui_page_viewed", { page: "project" });
  }, []);

  const data = useProjectPage(projectId);
  const { canWrite } = useUser();
  const { goBack } = useRouter();
  const proNotice = useProUpgradeNotice(data.refetchProject);
  const unlock = useSessionUnlock();

  return (
    <ProjectScreen
      projectName={projectName}
      projectStatus={projectStatus}
      data={data}
      canWrite={canWrite}
      proNotice={proNotice}
      unlock={unlock}
      onLeave={goBack}
    />
  );
}
