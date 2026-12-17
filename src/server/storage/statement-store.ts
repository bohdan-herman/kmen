import "server-only";

/**
 * Original statement files in the private R2 bucket (ADR 0007): no public
 * access, no custom domain, no presigned URLs — bytes go in and out only
 * through the Worker after an authorisation check. Keys are built here and
 * never sent to the client (T-FILE-01).
 */
export type StoredFileKind = "xlsx" | "csv";

/** The allowlisted content types; anything else is refused on upload (T-FILE-03). */
export const STATEMENT_CONTENT_TYPES: Readonly<Record<StoredFileKind, string>> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};

/** `org/{orgId}/statements/{fileId}/{sha256}.{ext}`; the file id is random (UUID v4). */
export function statementKey(orgId: string, fileId: string, sha256: string, kind: StoredFileKind): string {
  return `org/${orgId}/statements/${fileId}/${sha256}.${kind}`;
}

export type StatementStore = Pick<R2Bucket, "put" | "get" | "delete">;

/**
 * Stores the bytes; R2 recomputes the SHA-256 and refuses the write if it
 * differs (T-FILE-02, third check after the browser and the Worker).
 */
export async function putStatement(store: StatementStore, key: string, bytes: Uint8Array<ArrayBuffer>, kind: StoredFileKind, sha256: string): Promise<void> {
  await store.put(key, bytes, { sha256, httpMetadata: { contentType: STATEMENT_CONTENT_TYPES[kind] } });
}

export async function getStatement(store: StatementStore, key: string): Promise<{ body: ReadableStream; size: number } | null> {
  const object = await store.get(key);
  return object === null ? null : { body: object.body, size: object.size };
}
