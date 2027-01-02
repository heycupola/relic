---
"@repo/cli": minor
---

`relic agent guard` now refuses Relic commands that hand out secret values outside the agent policy and the approval: `relic run`, `relic export`, `relic shell`, `relic access run`, `relic env run`, `relic env use`, `relic secrets get`, `relic history --reveal`, `relic vault reveal` and `relic mcp --approval off`. It finds them with a full path and inside `script`, `sh -c`, `env -S`, `xargs` and `$(which relic)`. It also finds guarded commands written as `relic -- recovery create`, which it missed before. If your agent ran `relic run` itself, use `relic mcp --mode review` instead.
