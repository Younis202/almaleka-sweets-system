/* أول صفحة حسب الدور — المالك والمدير على بوابة الاختيار. */
export function homeFor(role: string): string {
  if (role === "CASHIER") return "/pos";
  if (role === "FACTORY") return "/production";
  return "/gate";
}
