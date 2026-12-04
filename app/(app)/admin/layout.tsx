import Link from 'next/link';
import { requireStaff } from '@/lib/session';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaff();
  const items = [
    { href: '/admin', label: 'Dashboard' },
    { href: '/admin/moderation', label: 'Moderation' },
    ...(s.isAdmin ? [
      { href: '/admin/resources', label: 'Resources' }, { href: '/admin/residents', label: 'Residents' },
      { href: '/admin/policies', label: 'Policies' }, { href: '/admin/devices', label: 'Displays' }, { href: '/admin/audit', label: 'Audit trail' },
    ] : []),
  ];
  return (
    <>
      <nav aria-label="Admin" className="mb-6 flex gap-2 overflow-x-auto border-b border-line pb-3">
        {items.map((i) => <Link key={i.href} href={i.href} className="btn btn-ghost btn-sm whitespace-nowrap">{i.label}</Link>)}
      </nav>
      {children}
    </>
  );
}
