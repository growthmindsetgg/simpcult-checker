import type { Metadata } from "next";
import { AdminQueue } from "./AdminQueue";

export const metadata: Metadata = { title: "Admin", robots: { index: false } };

export default function AdminPage() {
  return (
    <section className="page max-w-6xl">
      <AdminQueue />
    </section>
  );
}
