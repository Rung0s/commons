import { Display } from '@/components/Display';
export const metadata = { title: 'Room display' };
export default async function DisplayPage({ params }: { params: Promise<{ device: string }> }) {
  const { device } = await params;
  return <Display device={device} />;
}
