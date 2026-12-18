import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './layouts/AppLayout';
import { NAV_ITEMS } from './layouts/nav';
import { ClusterPage } from './pages/ClusterPage';
import { KeyBrowserPage } from './pages/KeyBrowserPage';
import { OverviewPage } from './pages/OverviewPage';
import { PendingPage } from './pages/PendingPage';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<OverviewPage />} />
        <Route path="/cluster" element={<ClusterPage />} />
        <Route path="/keys" element={<KeyBrowserPage />} />
        {NAV_ITEMS.filter((item) => item.phase !== undefined).map((item) => (
          <Route key={item.path} path={item.path} element={<PendingPage item={item} />} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
