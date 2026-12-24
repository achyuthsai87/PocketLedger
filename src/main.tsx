import { handleDropboxReturn } from './app/dropboxAuth';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import './styles/index.css';
import { snapshotBeforeUpgrade } from './data/upgradeSnapshot';
import { initTrace } from './app/trace';
import { installFastTap } from './app/fastTap';
import { installTextScale } from './app/textScale';

handleDropboxReturn();
initTrace();
installFastTap();
installTextScale();

// Keep browser menus and text selection inside editors, including in sheet portals.
// Let events bubble so app gestures such as transaction options still run.
function guardSelection(event: Event) {
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input:read-write, textarea:read-write'))) return;
  event.preventDefault();
}
for (const type of ['contextmenu', 'selectstart', 'dragstart', 'copy', 'cut', 'paste']) {
  document.addEventListener(type, guardSelection);
}

// Before the database is upgraded to a newer shape, keep a copy of what is there (never blocks the app).
void snapshotBeforeUpgrade(__APP_VERSION__).finally(() => {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
