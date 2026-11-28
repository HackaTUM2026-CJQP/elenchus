/**
 * The anonymous install ID and the per-question dedup key.
 *
 * The install ID is a random UUID created once and kept in
 * `browser.storage.local`; it never leaves the browser. Attempts carry only
 * `hex(SHA-256(installId + ":" + questionId))`, so the backend can drop a
 * second attempt at the same question, but can't link two attempts of one
 * student across questions.
 */

const installIdItem = storage.defineItem<string>("local:installId");

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let installId: Promise<string> | null = null;

/** Returns the install ID, creating it on first use. */
export function getInstallId(): Promise<string> {
  installId ??= (async () => {
    const stored = await installIdItem.getValue();
    if (stored && UUID_PATTERN.test(stored)) {
      return stored;
    }
    const created = crypto.randomUUID();
    await installIdItem.setValue(created);
    return created;
  })().catch((error: unknown) => {
    installId = null;
    throw error;
  });
  return installId;
}

/** Lowercase hex SHA-256 of a UTF-8 string. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function computeDedupKey(
  installId: string,
  questionId: string,
): Promise<string> {
  return sha256Hex(`${installId}:${questionId}`);
}

/** The dedup key of this install for a question (64 hex characters). */
export async function getDedupKey(questionId: string): Promise<string> {
  return computeDedupKey(await getInstallId(), questionId);
}
