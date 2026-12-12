import React, { useEffect, useState } from 'react';
import { loadCompanySettings } from '../../services/settingsService';
import { BRAND_ASSETS, getCustomLogo } from '../../utils/brandAssets';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'full' | 'icon' | 'badge';
  className?: string;
  isDark?: boolean;
  customLogoUrl?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md', variant = 'full', className = '', isDark = true, customLogoUrl,
}) => {
  const [activeLogo, setActiveLogo] = useState(() => customLogoUrl || getCustomLogo(loadCompanySettings(), isDark));

  useEffect(() => {
    const update = () => setActiveLogo(customLogoUrl || getCustomLogo(loadCompanySettings(), isDark));
    update();
    window.addEventListener('company-settings-updated', update);
    return () => window.removeEventListener('company-settings-updated', update);
  }, [customLogoUrl, isDark]);

  const dimensions = { sm: 'w-7 h-7', md: 'w-10 h-10', lg: 'w-14 h-14', xl: 'w-20 h-20' }[size];
  const titleSize = { sm: 'text-xs', md: 'text-sm', lg: 'text-lg', xl: 'text-2xl' }[size];
  const image = (
    <span className={`${dimensions} shrink-0 flex items-center justify-center rounded-lg ${isDark ? 'bg-white p-1' : ''}`}>
      <img src={activeLogo || BRAND_ASSETS.logo} alt="DURRAT AL-SAFEER" className="w-full h-full object-contain" onError={() => setActiveLogo('')} />
    </span>
  );
  if (variant === 'icon') return <span className={`inline-flex ${className}`}>{image}</span>;
  return (
    <div className={`inline-flex items-center gap-3 ${variant === 'badge' ? 'rounded-xl border border-emerald-200 px-3 py-1.5' : ''} ${className}`}>
      {image}
      <div className={`flex flex-col text-start ${isDark ? 'text-white' : 'text-slate-900'}`}>
        <span className={`${titleSize} font-black`}>درة السفير</span>
        <span className={`text-[9px] font-bold tracking-wider ${isDark ? 'text-emerald-200' : 'text-emerald-700'}`}>DURRAT AL-SAFEER</span>
      </div>
    </div>
  );
};
