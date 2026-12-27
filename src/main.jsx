import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { reloadOnUpdate } from './lib/update.js'

// Before anything is shown, so the address the app was opened with is still the one in the bar.
reloadOnUpdate()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)
