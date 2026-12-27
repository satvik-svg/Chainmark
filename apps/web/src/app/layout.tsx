import type { Metadata } from "next";
import { IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Chainmark — Supply chain security",
  description:
    "Verify every vendor once, map fourth-party dependencies, catch live domain contradictions, and record executive sign-offs.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} dark`}>
      <body className="min-h-screen overflow-x-hidden bg-[#0B0D12] font-sans text-[#F1F3F7] antialiased selection:bg-[#2DD4BF]/25 selection:text-[#F1F3F7]">
        {children}
      </body>
    </html>
  );
}
