import type { Pointer } from "bun:ffi";
import { getLibrary } from "./helper";

type LibraryType = Awaited<ReturnType<typeof getLibrary>>;

export class RunnerBridge {
  private lib: LibraryType;
  private static instance: RunnerBridge | null = null;
  private static instancePromise: Promise<RunnerBridge> | null = null;

  private constructor(lib: LibraryType) {
    this.lib = lib;
  }

  static async getInstance(): Promise<RunnerBridge> {
    if (RunnerBridge.instance) {
      return RunnerBridge.instance;
    }

    if (RunnerBridge.instancePromise) {
      return RunnerBridge.instancePromise;
    }

    RunnerBridge.instancePromise = (async () => {
      const lib = await getLibrary();
      RunnerBridge.instance = new RunnerBridge(lib);
      return RunnerBridge.instance;
    })();

    return RunnerBridge.instancePromise;
  }

  /**
   * On macOS and Linux the runner replaces this process with the command, so this only returns
   * (-1) when the command could not be started. On Windows it returns the command's exit code.
   */
  runWithSecrets(command: Pointer, secrets: Pointer): number {
    return this.lib.symbols.run_with_secrets(command, secrets);
  }
}
