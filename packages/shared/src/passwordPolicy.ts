export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const COMMON_BREACHED_PASSWORDS = new Set([
  "password",
  "password123",
  "password1234",
  "12345678",
  "123456789",
  "1234567890",
  "qwertyuiop",
  "qwerty123",
  "admin12345",
  "arcadeclash",
  "derasarium",
  "derasarium123",
  "derasarium2026",
  "letmein123",
  "welcome123",
  "iloveyou123",
  "sunshine1",
  "princess1",
  "dragon123",
  "football1",
  "master123",
  "abc12345",
  "shadow123",
]);

const SEQUENTIAL_PASSWORDS = new Set(["123456789", "987654321", "abcdefgh"]);

export type PasswordPolicyResult = {
  valid: boolean;
  error?: string;
};

export type PasswordRequirementsStatus = {
  minLength: boolean;
  maxLength: boolean;
  notCommon: boolean;
  notSimplePattern: boolean;
  valid: boolean;
};

export function evaluatePasswordRequirements(password: string): PasswordRequirementsStatus {
  const value = typeof password === "string" ? password : "";
  const minLength = value.length >= PASSWORD_MIN_LENGTH;
  const maxLength = value.length <= PASSWORD_MAX_LENGTH;
  const normalized = value.toLowerCase().trim();
  const hasInput = normalized.length > 0;
  const notCommon = hasInput && !COMMON_BREACHED_PASSWORDS.has(normalized);
  const notRepeating = hasInput && !/^(.)\1+$/.test(normalized);
  const notSequential = hasInput && !SEQUENTIAL_PASSWORDS.has(normalized);
  const notSimplePattern = notRepeating && notSequential;

  return {
    minLength,
    maxLength,
    notCommon,
    notSimplePattern,
    valid: minLength && maxLength && notCommon && notSimplePattern,
  };
}

export function validatePasswordPolicy(password: string): PasswordPolicyResult {
  if (typeof password !== "string") {
    return { valid: false, error: "Password must be a valid string." };
  }

  if (password.length < PASSWORD_MIN_LENGTH) {
    return { valid: false, error: "Password must be at least 8 characters long." };
  }

  if (password.length > PASSWORD_MAX_LENGTH) {
    return { valid: false, error: "Password must not exceed 128 characters." };
  }

  const normalized = password.toLowerCase().trim();

  if (COMMON_BREACHED_PASSWORDS.has(normalized)) {
    return {
      valid: false,
      error: "This password is too common or easily guessable. Please choose a stronger password or passphrase.",
    };
  }

  if (/^(.)\1+$/.test(normalized)) {
    return {
      valid: false,
      error: "Password cannot be a single repeating character.",
    };
  }

  if (SEQUENTIAL_PASSWORDS.has(normalized)) {
    return {
      valid: false,
      error: "Password cannot be a simple sequential pattern.",
    };
  }

  return { valid: true };
}
