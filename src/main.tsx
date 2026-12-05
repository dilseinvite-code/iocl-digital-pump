import {StrictMode, Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
import './index.css';

// Customer QR links never download or initialize the authenticated workspace bundle.
const publicFuel = /^\/fuel(?:\/[^/]+)?\/?$/.test(window.location.pathname);
const Entry = publicFuel
  ? lazy(() => import('./frontend/pages/PublicFuelPage').then(m => ({default:m.PublicFuelPage})))
  : lazy(() => import('./App.tsx'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<p role="status" className="p-5 text-sm text-slate-600">Loading…</p>}><Entry /></Suspense>
  </StrictMode>,
);
