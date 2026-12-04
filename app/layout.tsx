import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Group Chat",
  description: "Group chat for OpenCode/Ollama",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
