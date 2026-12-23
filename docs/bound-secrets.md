# Binding secret values to their location

Status: step 1 of 2. Every client can read bound values. Nothing writes them yet, so existing and new values are not protected until step 2.

## Problem

All secrets in a project are encrypted with the same project key. AES-GCM detects a changed ciphertext, but nothing in it says which secret it belongs to. A server that can write the database can swap two values in the same project, for example return the staging `DATABASE_URL` for production, and the client decrypts it without noticing.

## Format

A bound value is `v2:` followed by `base64(IV || ciphertext || tag)`. Base64 has no colon, so a client that does not know the format rejects the value instead of misreading it. Values without the prefix are the original format.

The AES-GCM additional data is these four fields in order, each as its UTF-8 byte length in a big-endian uint32 followed by the bytes:

1. `relic-secret-v2`
2. The environment ID
3. The folder ID, or an empty string at the environment root
4. The secret name

Environments and folders are bound by ID because they can be renamed without re-encrypting their secrets. The project is not included because each project has its own key.

`packages/crypto` is the reference. `packages/crypto/scripts/generate-bound-secret-vector.ts` generates the vector that the TypeScript and Go implementations are tested against.

## Step 1: read

- The CLI, TUI, dashboard, Kubernetes operator, and Terraform provider read both formats.
- The backend returns the environment, folder, and name wherever a client needs them to decrypt or rotate a value. The fields are additions, so older clients keep working.
- Project key rotation keeps the format and location of each value.

## Step 2: write

Start this only after the step 1 releases of every client are in use. A client from before step 1 cannot read a bound value.

A project moves to the new format through a project key rotation that its owner chooses to run. Rotation re-encrypts every value under a new key, so no value in the original format exists under that key, and removing the prefix from a bound value makes decryption fail.

The backend has to:

- Record that a project uses bound values and tell clients, so they write that format.
- Reject values in the original format for such a project, including writes from older clients.
- Reject a rename without a new ciphertext, because the name is part of the additional data.
- Handle history entries from before a rename. They are bound to the name they had when they were encrypted, so restoring one needs re-encryption on the client.

Service accounts and integrations that cannot read the format must be updated before the owner rotates. The CLI should list what it can detect and ask first.

## What this does not prevent

- **Rollback.** The server can return an older value of the same secret that was encrypted under the current key.
- **Swapping whole environments or folders.** The server controls which ID a name refers to.
- **A server that supplies its own project key.** Project keys are wrapped with public keys the server knows, and the wrapping is not signed. A server can wrap a key it made and return values it chose.
- **A server that hides the setting.** If it tells a client that a project does not use bound values, the client writes values that are not bound.
- **Metadata disclosure.** Names, structure, and access patterns stay visible to the server.
