import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-lg px-6 py-20">
      <BrandLogo tone="light" />
      <h1 className="mt-4 text-xl">That page is not in the seat.</h1>
      <Link href="/leads" className="mt-4 inline-block text-copper">
        Back to leads
      </Link>
    </main>
  );
}
