import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AccessGate} from './components/AccessGate.tsx';
import {ProfileGate} from './components/ProfileGate.tsx';
import './index.css';
import {installMarqueeShield} from './shield/protection.ts';
import {syncTvDeviceAttribute} from './utils/tvEnvironment.ts';

installMarqueeShield();
syncTvDeviceAttribute();
if (typeof window !== 'undefined') {
  window.addEventListener('marquee:tv-detected', syncTvDeviceAttribute);
}

createRoot(document.getElementById('root')!).render(
  <AccessGate>
    <ProfileGate>
      <App />
    </ProfileGate>
  </AccessGate>
);
