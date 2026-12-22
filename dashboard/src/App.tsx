import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './layouts/AppLayout';

import { ClusterPage } from './pages/ClusterPage';
import { KeyBrowserPage } from './pages/KeyBrowserPage';
import { OverviewPage } from './pages/OverviewPage';
import { EventsPage, RequestsPage, StoragePage, SettingsPage } from './pages/InspectorPages';
import { FailureLab } from './pages/FailureLab';
import { BenchmarksPage } from './pages/BenchmarksPage';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<OverviewPage />} />
        <Route path="/overview" element={<OverviewPage />} />
        <Route path="/cluster" element={<ClusterPage />} />
        <Route path="/keys" element={<KeyBrowserPage />} />
        <Route path="/storage" element={<StoragePage />} />
        <Route path="/requests" element={<RequestsPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/failure-lab" element={<FailureLab />} />
        <Route path="/benchmarks" element={<BenchmarksPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
