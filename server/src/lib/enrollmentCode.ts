import { randomInt } from "node:crypto";

// No 0/O, 1/I/L, so codes are easy to read off a screen and type on a phone.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const ENROLLMENT_CODE_LENGTH = 8;

/** Random code in canonical form, e.g. "K7QM4XPD". */
export function generateEnrollmentCode() {
  let code = "";
  for (let i = 0; i < ENROLLMENT_CODE_LENGTH; i++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}

/** Accepts what a person might type ("k7qm-4xpd", "K7QM 4XPD") and returns canonical form. */
export function normalizeEnrollmentCode(input: string) {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

/** Display form, e.g. "K7QM-4XPD". */
export function formatEnrollmentCode(code: string) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
