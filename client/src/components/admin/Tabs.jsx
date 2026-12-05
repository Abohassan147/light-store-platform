import { useId, useRef } from 'react';

/* Accessible tab strip.

   `invalid` is the important prop: the product form spans seven tabs, and a
   server 400 about a field on the SEO tab used to be completely invisible
   while the admin stared at the Basic tab wondering why saving failed. An
   invalid tab shows a red dot so the error is always findable.

   Arrow keys move between tabs. The page is RTL, so ArrowLeft advances and
   ArrowRight goes back — matching where the tabs visually sit. */

export function Tabs({ tabs = [], value, onChange, className = '' }) {
  const baseId = useId();
  const refs = useRef([]);

  const focusTab = (index) => {
    const next = (index + tabs.length) % tabs.length;
    onChange?.(tabs[next].key);
    refs.current[next]?.focus();
  };

  const onKeyDown = (e, index) => {
    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        focusTab(index + 1); // RTL: left is "forward"
        break;
      case 'ArrowRight':
        e.preventDefault();
        focusTab(index - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusTab(0);
        break;
      case 'End':
        e.preventDefault();
        focusTab(tabs.length - 1);
        break;
      default:
    }
  };

  return (
    <div role="tablist" className={`tabs-bar ${className}`}>
      {tabs.map((tab, index) => {
        const active = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`${baseId}-tab-${tab.key}`}
            aria-selected={active}
            aria-controls={`${baseId}-panel-${tab.key}`}
            // Roving tabindex: one stop for the whole strip, arrows do the rest
            tabIndex={active ? 0 : -1}
            ref={(el) => {
              refs.current[index] = el;
            }}
            onKeyDown={(e) => onKeyDown(e, index)}
            onClick={() => onChange?.(tab.key)}
            className={`tab ${active ? 'tab-active' : ''}`}
          >
            {tab.label}

            {tab.badge != null && tab.badge !== 0 && (
              <span className="rounded-full bg-white/10 px-1.5 text-[10px] font-bold" dir="ltr">
                {tab.badge}
              </span>
            )}

            {tab.invalid && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-red-400"
                // Not colour-only: screen readers get the same signal
                role="img"
                aria-label="يحتوي على أخطاء"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/* Panels are UNMOUNTED when inactive rather than hidden. A hidden `required`
   input silently blocks submit with a browser message nobody can see — the
   exact failure mode a multi-tab form invites. Validation therefore runs on
   state (via the `invalid` flags above), not on hidden DOM nodes. */
export function TabPanel({ when, value, children }) {
  if (when !== value) return null;
  return (
    <div role="tabpanel" className="animate-fade-in">
      {children}
    </div>
  );
}

Tabs.Panel = TabPanel;
export default Tabs;
