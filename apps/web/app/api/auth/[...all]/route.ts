import { handler } from "@/lib/auth-server";

export const { GET, POST } = handler;

// SCIM uses these to update, deactivate, and delete users. The handler forwards any method.
export { POST as PUT, POST as PATCH, POST as DELETE };
