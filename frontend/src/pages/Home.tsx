import { Navigate } from 'react-router-dom';
import { useAgents } from '../agents';
import { DescribeAgent } from '../components/DescribeAgent';

// With agents the app opens on a new chat. Without one, the page asks what agent to build.
export function Home() {
  const { agents } = useAgents();

  if (!agents) return null;
  if (agents.length > 0) return <Navigate to="/chats/new" replace />;

  return (
    <main className="page first-agent">
      <h1>สร้าง agent ตัวแรก</h1>
      <p className="muted">บรรยายว่าอยากได้ agent แบบไหน AI จะร่าง instructions และเลือก tool ให้ คุณตรวจ ลองแชท และแก้ได้ก่อนบันทึก</p>
      <DescribeAgent />
    </main>
  );
}
