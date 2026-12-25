// Same length and character sets as SecretGenerator in the Mac app. The symbols leave out
// quotes, backslash, backtick, `$` and `|`, so a value survives shells and dotenv files.
const SETS = [
  "abcdefghijklmnopqrstuvwxyz",
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "0123456789",
  "!#%&()*+,-./:;<=>?@[]^_{}~",
];
const ALPHABET = SETS.join("");
const LENGTH = 24;
// Bytes at or above this would favor the first characters, so they are dropped.
const LIMIT = 256 - (256 % ALPHABET.length);

export function generatePassword() {
  for (;;) {
    let password = "";
    while (password.length < LENGTH) {
      for (const byte of crypto.getRandomValues(new Uint8Array(LENGTH * 2))) {
        if (byte < LIMIT && password.length < LENGTH) password += ALPHABET[byte % ALPHABET.length];
      }
    }
    if (SETS.every((set) => [...password].some((char) => set.includes(char)))) return password;
  }
}
