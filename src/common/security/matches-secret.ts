import { timingSafeEqual } from "crypto";

export function matchesSecret(
  secret: string | undefined,
  candidate: unknown,
): boolean {
  if (!secret || typeof candidate !== "string" || candidate.length === 0) {
    return false;
  }

  const expected = Buffer.from(secret);
  const received = Buffer.from(candidate);

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}
