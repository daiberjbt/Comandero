export const ADSENSE_CLIENT='ca-pub-4878491103809939';
export const ADSENSE_SLOT='7396382395';

export function canDisplayAds(input:{
  enabled:boolean; online:boolean; planTier:string; adFreeActive:boolean;
  adFreeVerified:boolean; adFreePermanent:boolean; inGracePeriod:boolean;
  authenticated:boolean; section:string;
}):boolean {
  return input.enabled && input.online && input.authenticated &&
    input.section==='ayuda' && (input.planTier==='basic' || input.planTier==='free') &&
    !input.adFreeActive && !input.adFreeVerified &&
    !input.adFreePermanent && !input.inGracePeriod;
}
