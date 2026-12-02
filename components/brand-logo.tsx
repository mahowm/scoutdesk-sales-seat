import Link from "next/link";
import { BRAND_NAME } from "@/lib/brand";

const HEIGHT = "h-6 w-auto md:h-[29px]";

export function BrandLogo({
  tone,
  href,
}: {
  tone: "light" | "dark";
  href?: string;
}) {
  const src = tone === "dark" ? "/brand/scoutdesk-logo-dark.svg" : "/brand/scoutdesk-logo.svg";
  const image = (
    <img src={src} alt={href ? "" : BRAND_NAME} className={HEIGHT} />
  );
  if (!href) return image;
  return (
    <Link href={href} aria-label={BRAND_NAME} className="inline-flex shrink-0">
      {image}
    </Link>
  );
}
