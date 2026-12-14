import { redirect } from "next/navigation";

/** Old Act as links land on Users, where the recent list now sits. */
export default function AdminActAsPage() {
  redirect("/admin/users");
}
