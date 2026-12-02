import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Default 30s cuts off large list responses (e.g. all POs) on slow backend→DB links.
  experimental: { proxyTimeout: 180_000 },
  // Contact card linked from every email signature and from /public/contact: download as a vCard.
  async headers() {
    return [
      {
        source: "/construct_scenery_contact.vcf",
        headers: [
          { key: "Content-Type", value: "text/vcard; charset=utf-8" },
          { key: "Content-Disposition", value: 'attachment; filename="construct_scenery_contact.vcf"' },
        ],
      },
    ];
  },
  async rewrites() {
    const backendUrl = process.env.BACKEND_URL ?? "http://localhost:5001";
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: "/uploads/:path*",
        destination: `${backendUrl}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
