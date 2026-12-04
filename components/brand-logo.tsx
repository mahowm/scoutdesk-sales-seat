import Link from "next/link";
import { BRAND_WORDMARK } from "@/lib/brand";

const HEIGHT = "h-6 w-auto max-w-full md:h-[29px]";

export function BrandLogo({
  tone,
  href,
}: {
  tone: "light" | "dark";
  href?: string;
}) {
  const src = tone === "dark" ? "/brand/scoutdesk-logo-dark.svg" : "/brand/scoutdesk-logo.svg";
  const image = (
    <img src={src} alt={href ? "" : BRAND_WORDMARK} className={HEIGHT} />
  );
  if (!href) return image;
  return (
    <Link href={href} aria-label={BRAND_WORDMARK} className="inline-flex min-w-0 max-w-full">
      {image}
    </Link>
  );
}
