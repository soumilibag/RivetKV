import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { recorded } from './api/recording';
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom';
import Landing from './site/Landing';
import { TelemetryProvider } from './features/telemetry/TelemetryProvider';
import { SettingsProvider } from './hooks/useSettings';
import './styles/index.css';
import './styles/inspect.css';

const App = lazy(() => import('./App'));
const Router = recorded ? HashRouter : BrowserRouter;
const queryClient = new QueryClient();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Router>
        <Routes>
          {recorded && <Route path="/" element={<Landing />} />}
          <Route
            path="*"
            element={
              <SettingsProvider>
                <TelemetryProvider>
                  <Suspense
                    fallback={
                      <p className="p-8" role="status">
                        Opening RivetKV…
                      </p>
                    }
                  >
                    <App />
                  </Suspense>
                </TelemetryProvider>
              </SettingsProvider>
            }
          />
        </Routes>
      </Router>
    </QueryClientProvider>
  </StrictMode>,
);
