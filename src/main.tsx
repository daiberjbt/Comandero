import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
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

createRoot(document.getElementById('root')!).render(<App />);
