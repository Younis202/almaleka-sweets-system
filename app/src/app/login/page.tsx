import { redirect } from "next/navigation";
import { db, dbReady } from "@/lib/infra/db";
import { currentUser } from "@/lib/infra/auth";
import LoginForm from "./login-form";
export const dynamic = "force-dynamic";
export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  await dbReady();
  const [demo, userCount] = await Promise.all([
    db.setting.findUnique({ where: { key: "demoData" } }), db.user.count()]);
  // ما بنبعتش قائمة أسماء/أدوار لشاشة الدخول (تعداد مستخدمين) — الدخول بالكود.
  return <LoginForm demo={demo?.value === "1"} needsBootstrap={userCount === 0} />;
}
