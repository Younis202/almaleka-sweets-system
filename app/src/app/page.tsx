import { redirect } from "next/navigation";
import { requireUser } from "@/lib/infra/auth";
import { homeFor } from "@/lib/home";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireUser();
  redirect(homeFor(user.role));
}
