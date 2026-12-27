import type { Metadata } from "next";
import "./globals.css";

const SITE_URL = "https://thebookingkit.dev";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: "/" },
  title: "The Booking Kit — The Headless Booking Primitive | Live Demo",
  description:
    "Interactive demo of The Booking Kit: open-source scheduling toolkit for developers. Live booking flow powered by @thebookingkit/core pure functions.",
  openGraph: {
    title: "The Booking Kit — The Headless Booking Primitive",
    description:
      "Production-grade scheduling infrastructure. Slot engine, Drizzle schema, and copy-paste React components.",
    url: SITE_URL,
    siteName: "The Booking Kit",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
