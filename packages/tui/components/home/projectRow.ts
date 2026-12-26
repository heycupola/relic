import type { Project } from "../../types/models";
import { fuzzyFilter } from "../../utils/fuzzy";
import { type RowContent, rightRoom, SIDE_GAP } from "../ui/List";
import { cells, clip, type Seg } from "../ui/segments";

const ORGANIZATION_WIDTH = 24;
/** An organization cut to less than this says nothing. */
const MIN_ORGANIZATION = 4;

/**
 * A project as a row of the list. Your own active project is the normal case and gets no label;
 * a shared or a restricted one says so at the right. In a narrow row the name comes first: the
 * organization takes only what the whole name leaves, and the label goes last, when the name
 * would have to go under its least width for it.
 */
export function projectRow(project: Project, _index: number, width: number): RowContent {
  const name = cells(project.name);
  const label =
    project.status === "shared" || project.status === "restricted" ? project.status : null;
  const showsLabel = label !== null && cells(label) <= rightRoom(width, name);
  const beside = showsLabel ? cells(label) + SIDE_GAP : 0;
  const room = width - 2 - name - SIDE_GAP - beside;

  const right: Seg[] = [];
  if (project.organizationName && room >= MIN_ORGANIZATION) {
    const organization = clip(project.organizationName, Math.min(ORGANIZATION_WIDTH, room));
    right.push({ text: organization, tone: "muted" });
    if (showsLabel) right.push({ text: " ".repeat(SIDE_GAP) });
  }
  if (showsLabel) right.push({ text: label, tone: label === "shared" ? "info" : "warning" });
  return { left: [{ text: project.name }], right };
}

/** The projects a filter keeps, best match first. The organization's name matches too. */
export function filterProjects(projects: readonly Project[], query: string): Project[] {
  return fuzzyFilter(projects, query, (project) =>
    project.organizationName ? `${project.name} ${project.organizationName}` : project.name,
  );
}
