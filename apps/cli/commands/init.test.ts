import { afterEach, expect, spyOn, test } from "bun:test";
import * as prompts from "@clack/prompts";
import * as auth from "@repo/auth";
import * as apiModule from "../lib/api";
import * as configModule from "../lib/config";
import * as projectsModule from "../lib/projects";
import { plain } from "../lib/ui.capture";
import init from "./init";

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

test("relic init quotes the name of the project it linked", async () => {
  const lines: string[] = [];
  spies.push(
    spyOn(configModule, "configExists").mockResolvedValue(false),
    spyOn(configModule, "saveConfig").mockResolvedValue(undefined as never),
    spyOn(configModule, "createRelicDir").mockResolvedValue(undefined as never),
    spyOn(auth, "validateSession").mockResolvedValue({
      isValid: true,
      isExpired: false,
    } as Awaited<ReturnType<typeof auth.validateSession>>),
    spyOn(apiModule, "getApi").mockReturnValue({} as apiModule.ProtectedApi),
    spyOn(projectsModule, "listAllProjects").mockResolvedValue([
      { id: "proj_1", name: "St. Mary Hospital", isArchived: false },
    ] as projectsModule.ProjectSummary[]),
    spyOn(prompts, "select").mockResolvedValue("proj_1"),
    spyOn(process.stderr, "write").mockImplementation(() => true),
    spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(plain(String(line)));
    }),
  );

  await init();

  expect(lines[0]).toEndWith(' Linked this directory to "St. Mary Hospital"');
});
