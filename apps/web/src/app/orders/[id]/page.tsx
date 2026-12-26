import { OrderDetailClient } from "@/components/OrderDetailClient";

export function generateStaticParams() {
  return [{ id: "view" }];
}

export default function OrderDetailPage() {
  return <OrderDetailClient />;
}
