import React from 'react';
import { createRoot } from 'react-dom/client';
import { installMiniEventReceiver } from './bridge';
import { BuddyApp } from './mascot/BuddyApp';
import { MiniApp } from './MiniApp';
import './mini.css';

installMiniEventReceiver();

const params = new URLSearchParams(window.location.search);
const isBuddy = params.get('mode') === 'buddy';

const rootEl = document.getElementById('mini-root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>{isBuddy ? <BuddyApp /> : <MiniApp />}</React.StrictMode>,
  );
}
