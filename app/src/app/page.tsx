import { requireUser } from "@/lib/infra/auth";
import { loadSnapshot } from "@/lib/infra/queries";
import Shell from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireUser();
  const data = await loadSnapshot(user);
  return <Shell data={data} />;
}
