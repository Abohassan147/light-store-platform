import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { SettingsProvider } from './context/SettingsContext';
import { UserProvider } from './context/UserContext';
import { CartProvider } from './context/CartContext';
import './i18n'; // initializes i18next before the first render
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <SettingsProvider>
        {/* No AuthProvider: the removed email/password admin login was its
            only consumer. One identity now — UserProvider's session cookie. */}
        <UserProvider>
          <CartProvider>
            <App />
          </CartProvider>
        </UserProvider>
      </SettingsProvider>
    </BrowserRouter>
  </React.StrictMode>
);
