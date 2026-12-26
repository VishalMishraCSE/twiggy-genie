import { GroupRoomClient } from "@/components/GroupRoomClient";

export function generateStaticParams() {
  return [{ token: "view" }];
}

export default function GroupRoomPage() {
  return <GroupRoomClient />;
}
