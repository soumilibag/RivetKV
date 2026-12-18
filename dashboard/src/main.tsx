import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import {recorded} from './api/recording';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import App from './App';
import { TelemetryProvider } from './features/telemetry/TelemetryProvider';
import { SettingsProvider } from './hooks/useSettings';
import './styles/index.css';
import './styles/inspect.css';

const Router = recorded?HashRouter:BrowserRouter;
const queryClient = new QueryClient();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SettingsProvider>
        <TelemetryProvider>
          <Router>
            <App />
          </Router>
        </TelemetryProvider>
      </SettingsProvider>
    </QueryClientProvider>
  </StrictMode>,
);
