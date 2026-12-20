import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";

export {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  evaluatePasswordRequirements,
  validatePasswordPolicy,
  type PasswordPolicyResult,
  type PasswordRequirementsStatus,
} from "@derasarium/shared";

const SALT_ROUNDS = 10;

export function hashPassword(password: string): Promise<string> {
  // Bcrypt truncates at 72 UTF-8 bytes. Version only the long-password format;
  // existing bcrypt records remain readable and ordinary passwords keep their format.
  if (Buffer.byteLength(password, "utf8") > 72) {
    const digest = createHash("sha256").update("derasarium-password-v1\0").update(password).digest("base64");
    return bcrypt.hash(digest, SALT_ROUNDS).then((hash) => `bcrypt-sha256-v1:${hash}`);
  }
  return bcrypt.hash(password, SALT_ROUNDS);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (typeof password !== "string" || password.length > 128 || typeof hash !== "string") {
    return Promise.resolve(false);
  }
  if (hash.startsWith("bcrypt-sha256-v1:")) {
    const digest = createHash("sha256").update("derasarium-password-v1\0").update(password).digest("base64");
    return bcrypt.compare(digest, hash.slice("bcrypt-sha256-v1:".length));
  }
  return bcrypt.compare(password, hash);
}
