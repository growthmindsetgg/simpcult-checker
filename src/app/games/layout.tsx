import { NoHeldEnter } from "@/components/NoHeldEnter";

export default function GamesLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <NoHeldEnter />
      {children}
    </>
  );
}
