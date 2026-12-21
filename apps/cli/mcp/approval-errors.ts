/** Shared so the desktop approval client can signal these without importing approval.ts. */
export class PromptUnavailableError extends Error {
  constructor(message = "No trusted approval prompt is available") {
    super(message);
    this.name = "PromptUnavailableError";
  }
}

export class PromptBusyError extends Error {
  constructor(message = "Too many approval requests are already waiting for the operator") {
    super(message);
    this.name = "PromptBusyError";
  }
}
