// E7ж (v5 т. 3.7) → D-752: cleaning text that leaves the machine as a report (`mandat doctor --report`, the desktop's
// "Copy diagnostic report") or sits in the local crash log. Pure; nothing here reads the env or a file.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Paths, the home directory, the user name and IPv4 addresses. */
export function anonymize(text: string, o: { home: string; user: string }): string {
  let s = text;
  if (o.home) s = s.split(o.home).join("<path>");
  s = s
    .replace(/[A-Za-z]:\\(?:[^\s\\]+\\)*[^\s\\]*/g, "<path>")
    .replace(/(?<![\w<])(?:~|\/(?:home|Users|mnt|root|tmp|var|opt|private|Volumes|Applications))(?:\/[^\s)]*)?/g, "<path>")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "<ip>");
  if (o.user && o.user.length >= 2) s = s.replace(new RegExp(`\\b${esc(o.user)}\\b`, "g"), "<user>");
  return s.replace(/<path>(?:\/[^\s)]*)?(?:\/?<path>)*/g, "<path>");
}

const R = "[REDACTED]";
/** The same prefixes as packages/redaction PREFIX_RULES (8.4), plus what a log line can carry. */
const SECRET_RULES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /sk-ant-[A-Za-z0-9_-]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bsb_secret_[A-Za-z0-9_-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g,
  /\bmdt_[A-Za-z0-9_.-]+/g,
];
const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|KEK|CREDENTIAL|COOKIE|SESSION|AUTH)/i;

/** A run that looks random: ≥ 32 characters with upper case, lower case and digits (not a hex hash). */
const randomish = (w: string) => w.length >= 32 && /[A-Z]/.test(w) && /[a-z]/.test(w) && /\d/.test(w) && !/^[0-9a-f]+$/.test(w);

/** anonymize + secrets: keys and tokens, NAME=value of secret names, URL credentials and query strings, random-looking runs. */
export function scrubDiagnostic(text: string, o: { home: string; user: string }): string {
  let s = text;
  for (const re of SECRET_RULES) s = s.replace(re, R);
  s = s
    .replace(/\b(Bearer|Basic|token)\s+[^\s"',;]+/gi, `$1 ${R}`)
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s&]+)/g, (m, name: string) => (SECRET_NAME.test(name) ? `${name}=${R}` : m))
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1<cred>@")
    .replace(/(\bhttps?:\/\/[^\s?#]+)\?[^\s#)]*/gi, `$1?${R}`)
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, (w) => (randomish(w) ? R : w));
  return anonymize(s, o);
}
