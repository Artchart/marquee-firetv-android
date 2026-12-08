import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {installMarqueeShield} from './shield/protection.ts';

installMarqueeShield();

createRoot(document.getElementById('root')!).render(<App />);
