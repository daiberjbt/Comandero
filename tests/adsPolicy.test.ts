import test from 'node:test';
import assert from 'node:assert/strict';
import {canDisplayAds} from '../src/utils/adsPolicy';
const free={enabled:true,online:true,authenticated:true,section:'ayuda',planTier:'free',adFreeActive:false,adFreeVerified:false,adFreePermanent:false,inGracePeriod:false};
test('AdSense only on eligible online free editorial section',()=>{
  assert.equal(canDisplayAds(free),true);
  assert.equal(canDisplayAds({...free,planTier:'basic'}),true);
  for(const override of [{enabled:false},{online:false},{authenticated:false},{section:'tables'},{section:'plan_publicidad'},{planTier:'pro'},{planTier:'local_ad_free'},{adFreeActive:true},{adFreeVerified:true},{adFreePermanent:true},{inGracePeriod:true}])assert.equal(canDisplayAds({...free,...override}),false);
});
