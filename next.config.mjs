/** @type {import('next').NextConfig} */

/* C-1212 SECURITY REVIEW — defense at the edge of :8094.
 *
 * CSP: Next 14.2's RSC payload ships inline <script> bootstrap blocks and
 * injects styles inline, so script/style need 'unsafe-inline' UNLESS the
 * response carries a nonce — nonce plumbing via middleware is the recorded
 * follow-up, not today's fiction. Everything else is locked: same-origin
 * only, no plugins, no framing, no base hijack, no form exfiltration.
 * `upgrade-insecure-requests` is DELIBERATELY absent: the dogfood surface
 * is plain HTTP on the VPS (:8094), and upgrading subresources there
 * would break the hub it protects. TLS at the edge is a named open item
 * in docs/SECURITY-1212.md, not a silently ignored one.
 */
const SECURITY_HEADERS = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
    ];
  },
};

export default nextConfig;
