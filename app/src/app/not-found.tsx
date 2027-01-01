import Link from "next/link";

/* صفحة مش موجودة بهوية النظام — مش صفحة Next الإنجليزية الخام. */
export default function NotFound() {
  return (
    <main className="min-h-dvh grid place-items-center bg-canvas px-4">
      <div className="card p-8 text-center max-w-md w-full">
        <p className="display text-5xl font-bold text-accent">٤٠٤</p>
        <h1 className="display text-2xl font-bold mt-3">الصفحة دي مش موجودة</h1>
        <p className="text-sm text-grey mt-2">يمكن اللينك قديم أو العنوان اتكتب غلط.</p>
        <Link href="/today" className="btn btn-primary mt-5 inline-flex">ارجع لحالة اليوم</Link>
      </div>
    </main>
  );
}
