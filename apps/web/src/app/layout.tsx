import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const hanken = localFont({ src: "./hanken.woff2", weight: "100 900", variable: "--hanken", display: "swap" });

export const metadata: Metadata = {
  title: "Chainmark — Supply chain security",
  description:
    "Verify every vendor once, map fourth-party dependencies, catch live domain contradictions, and record executive sign-offs.",
};

export const viewport: Viewport = {
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={hanken.variable} suppressHydrationWarning>
      <head>
        {/* Apply a saved preference before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            if (localStorage.getItem("chainmark-theme") === "dark") {
              document.documentElement.dataset.theme = "dark";
            }
          } catch {}
        ` }} />
      </head>
      <body className="min-h-screen overflow-x-hidden bg-[#F8F9FB] font-sans text-[#172235] antialiased selection:bg-[#2456A2]/25 selection:text-[#172235]">
        {children}
      </body>
    </html>
  );
}
