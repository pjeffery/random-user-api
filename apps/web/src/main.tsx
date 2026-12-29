import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import PublicGenerator from './PublicGenerator.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/^\/admin(?:\/|$)/.test(window.location.pathname)
      ? <App />
      : <PublicGenerator />}
  </StrictMode>,
)
