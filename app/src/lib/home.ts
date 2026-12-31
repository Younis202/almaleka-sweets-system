/* أول صفحة حسب الدور — من غير بوابة. */
export function homeFor(role: string): string {
  if (role === "CASHIER") return "/pos";
  if (role === "FACTORY") return "/production";
  return "/today";
}
