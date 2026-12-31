import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "आवाज़ दुकान · Awaaz Dukaan",
    short_name: "आवाज़ दुकान",
    description: "Speak and snap: turn your craft into a verifiable online shop.",
    start_url: "/sell",
    scope: "/",
    display: "standalone",
    background_color: "#fbf6ee",
    theme_color: "#b4472b",
    lang: "hi",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
