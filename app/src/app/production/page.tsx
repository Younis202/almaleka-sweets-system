import { redirect } from "next/navigation";
import { requireUser } from "@/lib/infra/auth";
import { loadSnapshot } from "@/lib/infra/queries";
import Shell from "@/components/shell";
import { homeFor } from "@/lib/home";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  if (!["OWNER","ADMIN","FACTORY"].includes(user.role)) redirect(homeFor(user.role));
  const data = await loadSnapshot(user, { screen: "production" });
  return <Shell data={data} screen="production" />;
}
