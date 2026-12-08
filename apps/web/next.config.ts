import type { NextConfig } from "next";

// D-947: the online web (MANDAT_ONLINE=1 at build) adds a Content-Security-Policy and HSTS. Framing is refused twice
// (frame-ancestors and X-Frame-Options); scripts and connections only from this origin, forms only here or to GitHub's,
// Google's or GitLab's sign-in. 'unsafe-inline' stays for Next's inline boot scripts and the sandboxed visual frames (srcdoc inherits the
// policy) — a nonce per request is the follow-up. The desktop (127.0.0.1, voice, local models) keeps its old headers.
export function onlineCsp(dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://avatars.githubusercontent.com",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self' blob: data:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://github.com https://accounts.google.com https://gitlab.com", // D-1049: the sign-in redirects
    "object-src 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

export function securityHeaders(env: Record<string, string | undefined>): { key: string; value: string }[] {
  const base = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    // D-581: Jarvis (D-556) listens through this page's microphone; this origin only, no camera, no location
    { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  ];
  if (env.MANDAT_ONLINE !== "1") return base;
  return [
    ...base,
    { key: "Content-Security-Policy", value: onlineCsp(env.NODE_ENV === "development") },
    // two years, subdomains; preload only once the domain is submitted by hand (hstspreload.org)
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}

// D-284: no sharp; D-285: workspace packages are built JS (dist), pg/typescript stay external on the server.
export const config: NextConfig = {
  poweredByHeader: false,
  images: { unoptimized: true },
  serverExternalPackages: ["pg", "typescript"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders(process.env),
      },
    ];
  },
};

export default config;
