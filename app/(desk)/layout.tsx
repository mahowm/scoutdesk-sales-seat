import { DeskProvider } from "@/components/desk-provider";

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  return <DeskProvider>{children}</DeskProvider>;
}
