import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { auth } from './services/firebaseClient';
import { onIdTokenChanged } from 'firebase/auth';
import { bindAccountScope, verifiedAccountScope } from './db/accountScope';
import './index.css';
import { setPwaOfflineReady, setPwaUpdateAvailable } from './services/pwaUpdater';

// Prompt-based PWA Service Worker registration: never force-reloads mid-order or mid-checkout
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    setPwaUpdateAvailable(updateSW);
  },
  onOfflineReady() {
    setPwaOfflineReady();
  },
});

const root = createRoot(document.getElementById('root')!);
void auth.authStateReady().then(() => {
  const scope = verifiedAccountScope(auth.currentUser);
  bindAccountScope(scope);
  onIdTokenChanged(auth, user => {
    if (verifiedAccountScope(user) !== scope) window.location.reload();
  });
  root.render(<App />);
}).catch(() => {
  root.render(<div role="alert">No se pudo restaurar la sesión. Recarga Comandero.</div>);
});
