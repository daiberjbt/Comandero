import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Safe PWA Service Worker registration with automatic update handling
registerSW({
  immediate: true,
  onRegisteredSW() {
    // SW registered for offline capability without wiping pending IndexedDB outbox
  },
});

createRoot(document.getElementById('root')!).render(<App />);
