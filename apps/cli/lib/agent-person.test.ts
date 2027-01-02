import { describe, expect, test } from "bun:test";
import { guardToolCall } from "../commands/agent";
import { checkToolCall } from "./agent-guard";

const bash = (command: string, tool = "Bash") =>
  checkToolCall({ tool, input: { command }, cwd: "/tmp" }, { home: "/nonexistent", env: {} });

const COMMANDS = [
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

/** Ways to run a line, most of them with a terminal that no person looks at. */
const WAYS: Record<string, (line: string) => string> = {
  "by itself": (line) => line,
  "with a full path": (line) => `/usr/local/bin/${line}`,
  "with a path from HOME": (line) => `~/.bun/bin/${line}`,
  "after cd": (line) => `cd /tmp && ${line}`,
  "with sudo and env": (line) => `sudo -u ada env A=1 ${line}`,
  "with input": (line) => `yes | ${line}`,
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

describe("commands that a person has to run", () => {
  for (const [way, wrap] of Object.entries(WAYS)) {
    test.each(COMMANDS)(`stops %s ${way}`, async (command) => {
      expect(await bash(wrap(command))).toEqual({ kind: "person", command });
    });
  }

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
    "relic run -e development -- bun test",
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
});
