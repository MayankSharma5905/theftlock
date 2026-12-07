/** Strips spaces and dashes people type when copying an IMEI. */
export function cleanImei(input: string) {
  return input.replace(/[\s-]/g, "");
}

/** Same rule as the server: 15 digits, last one a Luhn check digit. */
export function isValidImei(imei: string) {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let d = Number(imei[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}
