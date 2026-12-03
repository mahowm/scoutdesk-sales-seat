import type { Metadata, Viewport } from "next";
import { Figtree, Fraunces } from "next/font/google";
import { InstallBanner } from "@/components/install-banner";
import { NavigationProgress } from "@/components/navigation-progress";
import { RouteTitle } from "@/components/route-title";
import { BRAND_NAME } from "@/lib/brand";
import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
});

export const metadata: Metadata = {
  title: {
    default: BRAND_NAME,
    template: `%s · ${BRAND_NAME}`,
  },
  description: `${BRAND_NAME} for your leads and messages.`,
  applicationName: BRAND_NAME,
  robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: BRAND_NAME,
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/favicon.svg" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: "#241f1a",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body className={`${figtree.variable} ${fraunces.variable} antialiased`}>
        <RouteTitle />
        <NavigationProgress />
        {children}
        <InstallBanner />
      </body>
    </html>
  );
}
