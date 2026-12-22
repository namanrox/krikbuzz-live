'use client';

import { useRef } from 'react';

/** Accessible tabs (WAI-ARIA pattern): arrow keys / Home / End move between tabs. */
export default function Tabs({ tabs, active, onChange, idPrefix = 'tab' }) {
  const refs = useRef([]);

  function onKeyDown(e, index) {
    let next = null;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div className="tabs" role="tablist" aria-label="Match centre sections">
      {tabs.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => (refs.current[i] = el)}
          id={`${idPrefix}-${t.id}`}
          role="tab"
          type="button"
          aria-selected={active === t.id}
          aria-controls={`${idPrefix}-panel-${t.id}`}
          tabIndex={active === t.id ? 0 : -1}
          className={`tab ${active === t.id ? 'tab-active' : ''}`}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          <span aria-hidden="true">{t.icon}</span> {t.label}
          {t.badge ? (
            <span className="badge" aria-label={`${t.badge} new`}>
              {t.badge > 9 ? '9+' : t.badge}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
