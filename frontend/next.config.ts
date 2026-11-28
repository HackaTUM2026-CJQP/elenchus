import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    serverActions: {
      // Slide PDFs (max 25 MB in the backend) pass through a Server Function;
      // the extra megabyte covers the multipart overhead.
      bodySizeLimit: "26mb",
    },
  },
};

export default nextConfig;
