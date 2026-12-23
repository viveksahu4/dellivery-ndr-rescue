import { CustomerChat } from '@/components/CustomerChat';

export const dynamic = 'force-dynamic';

export default async function CustomerChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CustomerChat id={id} />;
}
