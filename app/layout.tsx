import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BackgroundFx } from "./bgfx";

export const metadata: Metadata = {
  title: "Farchat — your local agent, one message away",
  description:
    "Farchat connects a browser group chat to OpenCode running on your laptop. Send a prompt from anywhere; fc runs it locally and posts the reply.",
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
