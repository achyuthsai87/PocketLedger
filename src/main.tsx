import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import './styles/index.css';
import { snapshotBeforeUpgrade } from './data/upgradeSnapshot';

// Before the database is upgraded to a newer shape, keep a copy of what is there (never blocks the app).
void snapshotBeforeUpgrade(__APP_VERSION__).finally(() => {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
