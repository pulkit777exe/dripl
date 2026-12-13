import { redirect } from 'next/navigation';
import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar';
import { readSessionUserId } from '@/lib/server/session';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}): Promise<React.ReactNode> {
  const userId = await readSessionUserId();
  if (!userId) redirect('/login');

  return (
    <div className="flex h-dvh flex-col bg-background md:flex-row">
      <DashboardSidebar />
      <main className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
    </div>
  );
}
