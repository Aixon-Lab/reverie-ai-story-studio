import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import App from './App';
import './fonts.css';
import './theme.css';
import './mind.css';
import './styles/motion.css';
import './styles/motion-chat.css';
import './styles/motion-pages.css';
import './styles/motion-drawers.css';
import './styles/motion-panels.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      {/* framer-motion honours the OS reduced-motion setting everywhere. */}
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </BrowserRouter>
  </React.StrictMode>,
);
