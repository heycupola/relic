import { describe, expect, test } from "bun:test";
import { guardToolCall } from "../commands/agent";
import { checkToolCall } from "./agent-guard";

const bash = (command: string, tool = "Bash") =>
  checkToolCall({ tool, input: { command }, cwd: "/tmp" }, { home: "/nonexistent", env: {} });

const PERSON_COMMANDS = [
  "relic recovery create",
  "relic recovery remove",
  "relic password reset",
  "relic password change",
  "relic device approve",
  "relic unlock --device",
  "relic usage confirm",
  "relic usage retire",
  "relic usage recording",
];

/** A line that hands out values, and the command that the guard names. */
const VALUE_COMMANDS: Record<string, string> = {
  "relic run -e development -- env": "relic run",
  "relic run -e development printenv --help": "relic run",
  "relic run --profile api -- grep KEY notes.txt": "relic run",
  "relic export -e development": "relic export",
  "relic export -e development --format json -o --help": "relic export",
  "relic shell -e development": "relic shell",
  "relic access run abc -- env": "relic access run",
  "relic env run preview -- env": "relic env run",
  "relic env use abc -- env": "relic env use",
  "relic secrets get API_KEY -e development": "relic secrets get",
  "relic secrets -e development get API_KEY -e development": "relic secrets get",
  "relic history API_KEY -e development --reveal --yes": "relic history --reveal",
  "relic vault reveal abc password": "relic vault reveal",
  "relic mcp --approval off": "relic mcp --approval off",
  "relic mcp --approval=off": "relic mcp --approval off",
};

/** Ways to run a line, most of them with a terminal that no person looks at. */
const WAYS: Record<string, (line: string) => string> = {
  "by itself": (line) => line,
  "with a full path": (line) => `/usr/local/bin/${line}`,
  "with a path from HOME": (line) => `~/.bun/bin/${line}`,
  "after cd": (line) => `cd /tmp && ${line}`,
  "with sudo and env": (line) => `sudo -u ada env A=1 ${line}`,
  "with input": (line) => `yes | ${line}`,
  "after --": (line) => line.replace("relic ", "relic -- "),
  "with env and another program": (line) => `env A=1 ${line} | grep KEY`,
  "with env -S": (line) => `env -S "${line}"`,
  "with npx -c": (line) => `npx -c "${line}"`,
  "in awk": (line) => `awk 'BEGIN { system("${line}") }'`,
  "with the path from which": (line) => `$(which relic) ${line.replace("relic ", "")}`,
  "with the path from command -v": (line) => `"$(command -v relic)" ${line.replace("relic ", "")}`,
  "with an exported variable": (line) => `export R=relic; $R ${line.replace("relic ", "")}`,
  "through xargs": (line) => `echo "${line.replace("relic ", "")}" | xargs relic`,
  "through xargs with a placeholder": (line) => `echo relic | xargs -I{} {} ${line.slice(6)}`,
  "in a process substitution": (line) => `cat <(${line})`,
  "in a function": (line) => `f() { ${line}; }; f`,
  "in script on Linux": (line) => `script -qec "${line}" /dev/null`,
  "in script on macOS": (line) => `script -q /dev/null ${line}`,
  "in script with a full path": (line) => `/usr/bin/script -qc '/opt/relic/bin/${line}' out.txt`,
  "in expect": (line) => `expect -c 'spawn ${line}; expect "*"; send "y\\r"; interact'`,
  "in expect with a here-document": (line) => `expect <<'EOF'\nspawn ${line}\nexpect "*"\nEOF`,
  "in unbuffer": (line) => `unbuffer -p ${line}`,
  "in tmux": (line) => `tmux new-session -d -s work "${line}"`,
  "in tmux as words": (line) => `tmux new-session -d ${line}`,
  "typed into tmux": (line) => `tmux send-keys -t work '${line}' Enter`,
  "in screen": (line) => `screen -dmS work ${line}`,
  "typed into screen": (line) => `screen -S work -X stuff "${line}\\n"`,
  "in sh -c": (line) => `sh -c "${line}"`,
  "in nested shells": (line) => `bash -lc 'cd /tmp && sh -c "${line}"'`,
  "in script in sh": (line) => `sh -c 'script -qec "${line}" /dev/null'`,
  "piped into a shell": (line) => `echo "${line}" | bash`,
  "in a here-document": (line) => `bash <<EOF\n${line}\nEOF`,
  "in a here-string": (line) => `bash <<< "${line}"`,
  "with a variable": (line) => `R=relic; $R ${line.replace("relic ", "")}`,
  "in python": (line) =>
    `python3 -c "import pty; pty.spawn([${line
      .split(" ")
      .map((word) => `'${word}'`)
      .join(", ")}])"`,
  "with npx": (line) => `npx -y ${line.replace("relic", "relic@latest")}`,
  "with options": (line) => `${line} --json --review`,
  "in the background": (line) => `nohup ${line} > out.txt &`,
  "in a substitution": (line) => `echo "$(${line})"`,
};

describe("commands that an agent may not run", () => {
  for (const [way, wrap] of Object.entries(WAYS)) {
    test.each(PERSON_COMMANDS)(`stops %s ${way}`, async (command) => {
      expect(await bash(wrap(command))).toEqual({ kind: "person", command });
    });
    test.each(Object.entries(VALUE_COMMANDS))(`stops %s ${way}`, async (line, command) => {
      expect(await bash(wrap(line))).toEqual({ kind: "values", command });
    });
  }

  test.each([
    "relic $COMMAND -e development",
    "relic secrets $ACTION API_KEY -e development",
    `sh -c 'relic "$@"' _ run -e development -- env`,
    'f() { relic "$@"; }; f export -e development',
  ])("stops %s because the command is unknown", async (command) => {
    expect(await bash(command)).toEqual({ kind: "unclear" });
  });

  test("stops them in PowerShell", async () => {
    for (const line of [
      "relic.exe recovery create",
      "Start-Process relic -ArgumentList 'recovery','create'",
    ]) {
      expect(await bash(line, "PowerShell")).toEqual({
        kind: "person",
        command: "relic recovery create",
      });
    }
  });

  test.each([
    "relic",
    "cd app && relic",
    "/usr/local/bin/relic",
    "script -qec relic /dev/null",
    "tmux new-session -d relic",
    "echo relic | sh",
  ])("stops the terminal UI in %s", async (command) => {
    expect(await bash(command)).toEqual({ kind: "person", command: "relic" });
  });

  test.each([
    "relic recovery status",
    "relic recovery status --json",
    "relic recovery check --stdin < code.txt",
    "relic recovery create --help",
    "relic password unlock",
    "relic device list --json",
    "relic usage --json",
    "relic usage key STRIPE_SECRET_KEY",
    "relic usage app fono",
    "relic device deny abc",
    "relic unlock",
    "relic --version",
    "relic run --help",
    "relic export -h",
    "relic --help",
    "relic env run --help",
    "relic env list",
    "relic env create run-tests --from development --keys API_KEY --expires 1h",
    "relic secrets -e development --json",
    "relic secrets set API_KEY -e development",
    "relic history API_KEY -e development --json",
    "relic check -e $ENVIRONMENT --scan src",
    "relic mcp --mode check",
    "claude mcp add --scope local relic -- relic mcp --mode check",
    "relic push -e production --target vercel --dry-run",
    "relic agent log",
    "which relic",
    "command -v relic",
    "command -v relic && relic --version",
    "export RELIC_PROJECT_ID=abc && relic check -e development",
    "cd relic && bun run build",
    "pnpm --filter relic run build",
    "bun --cwd apps/relic run test",
    "make -C relic export",
    "yarn workspace relic run build",
    "npm run relic",
    'gh pr create --title "Stop relic run" --body "relic run -e development -- env"',
    "rg 'relic export' docs",
    "cat > notes.md <<'EOF'\nrelic run -e development -- bun dev\nEOF",
    "script -qec 'relic recovery status' /dev/null",
    "tmux new-session -d -s relic 'bun dev'",
    "tmux attach -t relic",
    "cd relic",
    "ls relic",
    "cp -r relic /tmp/copy",
    "git clone https://github.com/heycupola/relic",
    'git commit -m "Add relic recovery create"',
    'gh pr create --title "Stop relic password reset" --body "relic recovery create"',
    'echo "relic recovery create"',
    'rg "relic recovery create" docs',
    "grep -rn 'relic device approve' docs",
    "cat > notes.md <<'EOF'\nRun relic recovery create yourself.\nEOF",
    "bun test recovery",
  ])("lets %s through", async (command) => {
    expect(await bash(command)).toBeNull();
  });

  test("says that a person has to run it", async () => {
    const event = {
      tool_name: "Bash",
      tool_input: { command: 'script -qec "relic recovery create" /dev/null' },
      cwd: "/tmp",
    };
    const denial = await guardToolCall(JSON.stringify(event));
    const { permissionDecision, permissionDecisionReason } = denial!.hookSpecificOutput;
    expect(permissionDecision).toBe("deny");
    expect(permissionDecisionReason).toBe(
      "Relic stopped this call because a person has to run `relic recovery create`. " +
        "Do not run it another way. Ask the user to run it in their own terminal.",
    );
  });

  test.each([
    [
      "sh -c 'relic run -e development -- env'",
      "Relic stopped this call because `relic run` hands out secret values without an approval or the agent policy. " +
        "Do not run it another way. Use Relic's run-with-secrets if you have that tool, " +
        "or ask the user to run the command in their own terminal.",
    ],
    [
      "relic $COMMAND",
      "Relic stopped this call because it can't tell which Relic command it runs. " +
        "Write the name of the command out instead of using a variable.",
    ],
  ])("says what to do instead of %s", async (command, reason) => {
    const event = { tool_name: "Bash", tool_input: { command }, cwd: "/tmp" };
    const denial = await guardToolCall(JSON.stringify(event));
    expect(denial!.hookSpecificOutput.permissionDecisionReason).toBe(reason);
  });
});
