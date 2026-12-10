/**
 * LeftNavRail.tsx
 * Icon-based collapsible left nav for the full-screen map page.
 * Expands on hover to reveal labels, collapses back on mouse leave.
 */

import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MAP_NAV_ITEMS } from '../../lib/mapNavItems';

export function LeftNavRail() {
  const [expanded, setExpanded] = useState(false);
  const location = useLocation();

  const visibleItems = MAP_NAV_ITEMS.filter(item => item.href !== location.pathname);

  return (
    <nav
      className="tpl-left-rail z-50 fixed top-0 left-0 h-full flex flex-col pt-[20px]"
      style={{ 
        width: expanded ? 140 : 44, 
        backgroundColor: '#090a0c', 
        borderRight: '1px solid rgba(255, 255, 255, 0.06)',
        transition: 'width 0.2s cubic-bezier(0.2, 0, 0, 1)'
      }}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
    >
      <div className="flex-1 flex flex-col gap-[4px] overflow-hidden whitespace-nowrap">
        {visibleItems.map(({ href, icon: Icon, label }) => {
          const isActive = location.pathname === href;
          return (
            <Link
              key={href}
              to={href}
              className={`flex items-center transition-colors duration-150 group h-[36px] w-full`}
              title={label}
            >
              <div className="flex items-center justify-center w-[44px] h-[36px] shrink-0">
                <Icon size={18} strokeWidth={1.5} className={`${isActive ? 'text-white' : 'text-[#8ba1a1]'} group-hover:text-white transition-colors duration-150`} />
              </div>
              <div
                className="flex items-center flex-1 h-full overflow-hidden"
                style={{
                  opacity: expanded ? 1 : 0,
                  transition: expanded ? 'opacity 0.25s ease 0.1s' : 'opacity 0.1s ease',
                }}
              >
                <span 
                  className={`text-[10px] uppercase tracking-[0.06em] ${isActive ? 'font-semibold text-white' : 'font-medium text-[#8ba1a1]'} group-hover:text-white transition-colors duration-150`}
                >
                  {label}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
