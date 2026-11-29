import { useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { api, messageOf, Redirecting, type Me } from './api';
import { AgentsProvider } from './agents';
import { ChatsProvider } from './chats';
import { ConfirmProvider } from './components/Confirm';
import { Sidebar } from './components/Sidebar';
import { AllowedHosts } from './pages/AllowedHosts';
import { ChatPage } from './pages/ChatPage';
import { Audit } from './pages/Audit';
import { Connections } from './pages/Connections';
import { Home } from './pages/Home';
import { NewChat } from './pages/NewChat';
import { Workbench } from './pages/Workbench';

function SignedIn() {
  const [me, setMe] = useState<Me | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    api
      .me()
      .then(setMe)
      .catch((error) => {
        if (!(error instanceof Redirecting)) setProblem(messageOf(error));
      });
  }, []);

  if (problem) {
    return (
      <p className="page problems" role="alert">
        ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง ({problem})
      </p>
    );
  }
  if (!me) return null;

  return (
    <AgentsProvider>
      <ChatsProvider>
      <div className="shell">
        <Sidebar me={me} />
        <div className="shell-main">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/agents/:id" element={<Workbench />} />
            <Route path="/chats/new" element={<NewChat />} />
            <Route path="/chats/:chatId" element={<ChatPage />} />
            <Route path="/connections" element={<Connections />} />
            <Route path="/allowed-hosts" element={<AllowedHosts />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="*" element={<p className="page muted">ไม่พบหน้านี้</p>} />
          </Routes>
        </div>
      </div>
      </ChatsProvider>
    </AgentsProvider>
  );
}

function LoggedOut() {
  return (
    <>
      <main className="page empty-state">
        <h1>ออกจากระบบแล้ว</h1>
        <p className="muted">session ของ Agent Builder และ Portal จบแล้ว</p>
        <p style={{ marginTop: 16 }}>
          <a href="/auth/login">เข้าสู่ระบบอีกครั้ง</a>
        </p>
      </main>
    </>
  );
}

export function App() {
  return (
    <ConfirmProvider>
      <Routes>
        {/* Reached after logout, so it must not ask who is signed in. */}
        <Route path="/logged-out" element={<LoggedOut />} />
        <Route path="*" element={<SignedIn />} />
      </Routes>
    </ConfirmProvider>
  );
}
