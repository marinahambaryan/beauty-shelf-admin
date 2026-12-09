import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native modules for cutting photos out (lib/cutout.ts, lib/segment.ts): load them from node_modules.
  // Sculta (lib/model-3d.ts) loads its WebAssembly from its own folder.
  serverExternalPackages: ["onnxruntime-node", "sharp", "sculta-3d"],
  experimental: {
    // Photos to cut out can be up to 6 MB (people's own are up to 5 MB); what we store is far smaller.
    serverActions: { bodySizeLimit: "8mb" },
  },
};

export default nextConfig;
