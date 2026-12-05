import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocaleNavigate } from '../i18n/LocaleLink';
import { useUser } from '../context/UserContext';
import { DiscordIcon } from './icons';

// The single order entry point: logged-in customers go to the order form
// (which creates a real order in MongoDB); visitors get a Discord login
// prompt that returns them to the same order form after login.
export default function OrderButton({
  service,
  available = true,
  className = 'btn-gold w-full',
  // What the disabled button says — the card passes t('stock.soldOut') when
  // the block is stock, not an admin decision
  unavailableLabel,
}) {
  const { t } = useTranslation('common');
  const { user, loginWithDiscord } = useUser();
  const navigate = useLocaleNavigate();
  const [loginPrompt, setLoginPrompt] = useState(false);

  if (!available) {
    return (
      <button type="button" disabled className={className}>
        {unavailableLabel ?? t('availability.unavailable')}
      </button>
    );
  }

  const orderPath = `/services/${service.slug}/order`;

  const handleClick = () => {
    if (user) {
      navigate(orderPath);
    } else {
      setLoginPrompt(true);
    }
  };

  return (
    <div className="w-full">
      <button type="button" onClick={handleClick} className={className}>
        <DiscordIcon />
        {t('order.now')}
      </button>
      {loginPrompt && (
        <div className="mt-2 rounded-lg border border-gold/20 bg-gold/5 px-3 py-2.5 text-center">
          <p className="mb-2 text-xs text-gold-light">{t('auth.loginFirstOrder')}</p>
          <button
            type="button"
            onClick={() => loginWithDiscord(orderPath)}
            className="btn-outline w-full px-4 py-1.5 text-xs"
          >
            <DiscordIcon className="h-4 w-4" />
            {t('auth.loginWithDiscord')}
          </button>
        </div>
      )}
    </div>
  );
}
