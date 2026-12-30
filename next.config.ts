import { hostname, networkInterfaces } from "node:os";
import type { NextConfig } from "next";

/**
 * The addresses other devices on the network use to reach this machine.
 * `next dev` only serves its scripts to `localhost` unless told otherwise, so
 * without these a phone gets a page that renders but never becomes interactive.
 */
function ownNetworkHosts(): string[] {
  const hosts = new Set<string>();
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) hosts.add(address.address);
    }
  }
  const name = hostname().toLowerCase();
  if (name) {
    hosts.add(name);
    // The Bonjour name, for opening the app as http://my-mac.local:3000.
    if (!name.includes(".")) hosts.add(`${name}.local`);
  }
  return [...hosts];
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  allowedDevOrigins: ownNetworkHosts(),
  // Loaded by Node directly so every route shares one copy of the SMB client
  // (the connection pool compares its error classes with `instanceof`).
  serverExternalPackages: ["@clinth/smb3-client"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
