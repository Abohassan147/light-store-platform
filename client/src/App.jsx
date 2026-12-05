import { Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import RequireUser from './components/RequireUser';
import LocaleShell from './i18n/LocaleShell';
import Home from './pages/Home';
import Services from './pages/Services';
import ServiceDetails from './pages/ServiceDetails';
import Categories from './pages/Categories';
import CategoryPage from './pages/CategoryPage';
import Portfolio from './pages/Portfolio';
import PortfolioProject from './pages/PortfolioProject';
import Contact from './pages/Contact';
import Login from './pages/Login';
import PolicyPage from './pages/PolicyPage';
import NotFound from './pages/NotFound';
import OrderForm from './pages/OrderForm';
import Cart from './pages/Cart';
import CartCheckout from './pages/CartCheckout';
import OrderSuccess from './pages/OrderSuccess';
import OrderCancel from './pages/OrderCancel';
import Account from './pages/account/Account';
import MyOrders from './pages/account/MyOrders';
import MyOrderDetails from './pages/account/MyOrderDetails';
import AdminLogin from './pages/admin/Login';
import AdminLayout from './pages/admin/AdminLayout';
import Dashboard from './pages/admin/Dashboard';
import AnalyticsGuide from './pages/admin/dashboard/AnalyticsGuide';
import ServicesManage from './pages/admin/ServicesManage';
import CouponsManage from './pages/admin/CouponsManage';
import CategoriesManage from './pages/admin/CategoriesManage';
import PortfolioManage from './pages/admin/PortfolioManage';
import SettingsManage from './pages/admin/SettingsManage';
import OrdersManage from './pages/admin/OrdersManage';
import OrderDetailsAdmin from './pages/admin/OrderDetailsAdmin';
import ChatManage from './pages/admin/ChatManage';
import PoliciesManage from './pages/admin/PoliciesManage';
import MediaManage from './pages/admin/MediaManage';
import HomepageAdsManage from './pages/admin/HomepageAdsManage';
import ReviewsManage from './pages/admin/ReviewsManage';
import MonitoringManage from './pages/admin/MonitoringManage';

/* ONE storefront tree, rendered under TWO locale parents ('/' Arabic and
   '/en' English — see below). Paths are relative so the same element works
   under both prefixes; LocaleShell sets the language, <html lang/dir> and
   the persisted choice. Links inside pages use LocaleLink/useLocalePath
   (src/i18n/LocaleLink.jsx) so navigation never drops the /en prefix. */
const storefrontRoutes = (
  <Route element={<Layout />}>
    <Route index element={<Home />} />
    <Route path="services" element={<Services />} />
    <Route path="services/:slug" element={<ServiceDetails />} />
    <Route path="categories" element={<Categories />} />
    <Route path="categories/:slug" element={<CategoryPage />} />
    <Route
      path="services/:slug/order"
      element={
        <RequireUser>
          <OrderForm />
        </RequireUser>
      }
    />
    {/* Deliberately NOT behind RequireUser — a visitor may build a cart;
        only pricing it and checking out need a session */}
    <Route path="cart" element={<Cart />} />
    <Route
      path="cart/checkout"
      element={
        <RequireUser>
          <CartCheckout />
        </RequireUser>
      }
    />
    <Route path="portfolio" element={<Portfolio />} />
    <Route path="portfolio/:slugOrId" element={<PortfolioProject />} />
    <Route path="contact" element={<Contact />} />
    <Route path="login" element={<Login />} />
    <Route path="terms" element={<PolicyPage policyKey="terms" />} />
    <Route path="refund-policy" element={<PolicyPage policyKey="refund" />} />
    <Route path="privacy-policy" element={<PolicyPage policyKey="privacy" />} />
    <Route path="acceptable-use-policy" element={<PolicyPage policyKey="acceptable-use" />} />
    <Route path="support-policy" element={<PolicyPage policyKey="support" />} />
    <Route path="cookie-policy" element={<PolicyPage policyKey="cookies" />} />
    <Route
      path="account"
      element={
        <RequireUser>
          <Account />
        </RequireUser>
      }
    />
    <Route
      path="account/orders"
      element={
        <RequireUser>
          <MyOrders />
        </RequireUser>
      }
    />
    <Route
      path="account/orders/:id"
      element={
        <RequireUser>
          <MyOrderDetails />
        </RequireUser>
      }
    />
    <Route
      path="orders/:id/success"
      element={
        <RequireUser>
          <OrderSuccess />
        </RequireUser>
      }
    />
    <Route
      path="orders/:id/cancel"
      element={
        <RequireUser>
          <OrderCancel />
        </RequireUser>
      }
    />
    <Route path="*" element={<NotFound />} />
  </Route>
);

export default function App() {
  return (
    <Routes>
      {/* key per locale: without it React reconciles the two trees as the
          same components (same types, same positions), so pages under the
          shell never remount on an in-app language switch and their fetched
          data stays in the previous language until a hard refresh. The key
          forces a full remount → every page refetches with the new X-Locale. */}
      <Route path="/" element={<LocaleShell key="ar" locale="ar" />}>
        {storefrontRoutes}
      </Route>
      <Route path="/en" element={<LocaleShell key="en" locale="en" />}>
        {storefrontRoutes}
      </Route>

      <Route path="/admin/login" element={<AdminLogin />} />
      <Route
        path="/admin"
        element={
          <ProtectedRoute>
            <AdminLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="analytics-guide" element={<AnalyticsGuide />} />
        <Route path="orders" element={<OrdersManage />} />
        <Route path="orders/:id" element={<OrderDetailsAdmin />} />
        <Route path="chat" element={<ChatManage />} />
        <Route path="services" element={<ServicesManage />} />
        <Route path="coupons" element={<CouponsManage />} />
        <Route path="reviews" element={<ReviewsManage />} />
        <Route path="categories" element={<CategoriesManage />} />
        <Route path="portfolio" element={<PortfolioManage />} />
        <Route path="homepage-ads" element={<HomepageAdsManage />} />
        <Route path="media" element={<MediaManage />} />
        <Route path="policies" element={<PoliciesManage />} />
        <Route path="monitoring" element={<MonitoringManage />} />
        <Route path="settings" element={<SettingsManage />} />
      </Route>
    </Routes>
  );
}
