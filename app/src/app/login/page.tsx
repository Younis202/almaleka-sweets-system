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
  // الدخول التجريبي السريع بشرطين مع بعض: بيانات تجريبية في القاعدة
  // ووضع تجريبي/غير إنتاج. أكواد وأرقام التجربة ما بتتبعتش للعميل
  // أصلًا بره الشرط ده — مش مخفية بـCSS.
  const demoAllowed = demo?.value === "1" &&
    (process.env.ALMALEKA_DEMO_MODE === "1" || process.env.NODE_ENV !== "production");
  const demoRoles = demoAllowed ? [
    { label: "المالك", code: "owner", pin: "123456" },
    { label: "المدير", code: "admin", pin: "222222" },
    { label: "المصنع", code: "factory", pin: "3333" },
    { label: "الكاشير", code: "matafi1", pin: "4444" },
  ] : [];
  // ما بنبعتش قائمة أسماء/أدوار لشاشة الدخول (تعداد مستخدمين) — الدخول بالكود.
  return <LoginForm demoRoles={demoRoles} needsBootstrap={userCount === 0} />;
}
