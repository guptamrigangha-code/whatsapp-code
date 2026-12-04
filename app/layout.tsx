import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BackgroundFx } from "./bgfx";

export const metadata: Metadata = {
  title: "Farchat",
  description: "Chat with your agent from far — OpenCode/Ollama",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0c0d10",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <BackgroundFx />
        {children}
      </body>
    </html>
  );
}
