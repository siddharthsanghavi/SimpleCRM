import { OrgList } from '../companies/page';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return OrgList({ searchParams, kind: 'nonprofit' });
}
