import type { Project } from "../../types/models";
import { fuzzyFilter } from "../../utils/fuzzy";
import type { RowContent } from "../ui/List";
import { clip, type Seg } from "../ui/segments";

const ORGANIZATION_WIDTH = 24;

/**
 * A project as a row of the list. Your own active project is the normal case and gets no label;
 * a shared or a restricted one says so at the right.
 */
export function projectRow(project: Project): RowContent {
  const right: Seg[] = [];
  if (project.organizationName) {
    right.push({ text: clip(project.organizationName, ORGANIZATION_WIDTH), tone: "muted" });
  }
  if (project.status === "shared" || project.status === "restricted") {
    if (right.length > 0) right.push({ text: "  " });
    right.push({ text: project.status, tone: project.status === "shared" ? "info" : "warning" });
  }
  return { left: [{ text: project.name }], right };
}

/** The projects a filter keeps, best match first. The organization's name matches too. */
export function filterProjects(projects: readonly Project[], query: string): Project[] {
  return fuzzyFilter(projects, query, (project) =>
    project.organizationName ? `${project.name} ${project.organizationName}` : project.name,
  );
}
