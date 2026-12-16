import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMenuToken, hashMenuToken, hasPublicMenuPro, projectPublicMenu, projectPublicOffers, validateQRRequest } from '../server/publicMenuPolicy';
import type { RestaurantConfig, TableNode, MenuProduct } from '../src/types/models';
test('QR requires strictly active non-revoked Pro', () => {
  assert.equal(hasPublicMenuPro(undefined,100),false);
  assert.equal(hasPublicMenuPro({proRevoked:false,proExpiresAtMs:100},100),false);
  assert.equal(hasPublicMenuPro({proRevoked:true,proExpiresAtMs:101},100),false);
  assert.equal(hasPublicMenuPro({proRevoked:false,proExpiresAtMs:101},100),true);
});
test('QR tokens are opaque and hashable', () => {
  const a=generateMenuToken(), b=generateMenuToken();
  assert.match(a,/^[a-f0-9]{64}$/); assert.notEqual(a,b);
  assert.notEqual(hashMenuToken(a),a); assert.throws(()=>hashMenuToken('invalid'));
});
test('public projection excludes foreign, unavailable and private records', () => {
  const r={id:'r1',name:'Cafe',currency:'COP',categories:[],ownerId:'secret'} as unknown as RestaurantConfig;
  const t={restaurantId:'r1',name:'Mesa 1',kind:'table',status:'available',deleted:false,currentOrderId:'secret'} as TableNode;
  const p={id:'p1',restaurantId:'r1',name:'Cafe',price:5000,available:true,deleted:false,variants:[],addons:[],localImageDataUrl:'private',imageUrl:'javascript:alert(1)'} as unknown as MenuProduct;
  const result=projectPublicMenu(r,t,[p,{...p,id:'p2',restaurantId:'r2'},{...p,id:'p3',available:false}],false);
  assert.equal(result.products.length,1); assert.equal(result.orderingEnabled,false);
  assert.equal(result.products[0].imageUrl,undefined);
  assert.doesNotMatch(JSON.stringify(result),/secret|private|ownerId|currentOrderId/);
  assert.throws(()=>projectPublicMenu(r,{...t,restaurantId:'r2'},[p],true));
});

test('QR orders calculate canonical price and reject invalid selections',()=>{
 const product={id:'p1',restaurantId:'r1',name:'Cafe',price:5000,available:true,deleted:false,variants:[{id:'v1',name:'Grande',extraPrice:1000}],addons:[{id:'a1',name:'Leche',extraPrice:500}]} as unknown as MenuProduct;
 const line={productId:'p1',quantity:2,variantId:'v1',addonIds:['a1'],notes:'Sin azúcar',unitPrice:1};
 const result=validateQRRequest([line],[product],'r1');
 assert.equal(result?.[0].unitPrice,5000);assert.equal(result?.[0].variantPrice,1000);assert.equal(result?.[0].addons[0].extraPrice,500);
 assert.equal(validateQRRequest([{...line,quantity:11}],[product],'r1'),null);
 assert.equal(validateQRRequest([{...line,variantId:'bad'}],[product],'r1'),null);
 assert.equal(validateQRRequest([{...line,addonIds:['a1','a1']}],[product],'r1'),null);
 assert.equal(validateQRRequest([line],[product],'r2'),null);
 assert.equal(validateQRRequest([line],[{...product,available:false}],'r1'),null);
});

test('public promotions expose current available offers without private metadata',()=>{
 const now=Date.parse('2026-12-10T18:00:00Z');
 const product={id:'p1',restaurantId:'r1',name:'Cafe',price:5000,available:true,deleted:false,variants:[],addons:[]} as unknown as MenuProduct;
 const offer:import('../src/utils/menuOffers').MenuOffer={id:'privateOffer',name:'Dos cafés',enabled:true,startDate:'2026-12-10',endDate:'2026-12-10',weekdays:[4],startMinute:0,endMinute:1440,requirements:[{productId:'p1',quantity:2}],benefit:{kind:'combo',priceCop:8000}};
 const records=[{offer,revision:2}];
 const result=projectPublicOffers(records,[product],'r1',now+60000,now);
 assert.equal(result.length,1);assert.equal(result[0].priceCop,8000);assert.equal(result[0].savingsCop,2000);
 assert.doesNotMatch(JSON.stringify(result),/privateOffer|revision|restaurantId/);
 assert.equal(projectPublicOffers(records,[product],'r1',now,now).length,0);
 assert.equal(projectPublicOffers(records,[{...product,available:false}],'r1',now+60000,now).length,0);
 assert.equal(projectPublicOffers(records,[product],'r2',now+60000,now).length,0);
});

import {isQrThumbnailJpeg,qrThumbnailDataUrl,MAX_QR_THUMBNAIL_CHARS,MAX_QR_THUMBNAIL_DIMENSION} from '../src/utils/qrThumbnail';
test('only bounded JPEG thumbnails are projected; original stays private',()=>{
 assert.equal(MAX_QR_THUMBNAIL_CHARS,48000);
 assert.equal(MAX_QR_THUMBNAIL_DIMENSION,640);
 const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAEAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCrAQjn/9k=';
 assert.equal(isQrThumbnailJpeg(jpeg),true);
 assert.equal(qrThumbnailDataUrl(jpeg),'data:image/jpeg;base64,'+jpeg);
 assert.equal(isQrThumbnailJpeg(jpeg.slice(0,-4)),false);
 assert.equal(isQrThumbnailJpeg('/9j/'+'A'.repeat(48000)),false);
 assert.equal(isQrThumbnailJpeg('data:image/svg+xml;base64,AAAA'),false);
 const r={id:'r1',name:'Cafe',currency:'COP',categories:[]} as unknown as RestaurantConfig;
 const t={restaurantId:'r1',name:'Mesa 1',kind:'table',status:'available',deleted:false} as TableNode;
 const p={id:'p1',restaurantId:'r1',name:'Cafe',price:5000,available:true,deleted:false,variants:[],addons:[],qrThumbnailJpeg:jpeg,localImageDataUrl:'private-original',imageUrl:'https://example.com/old.jpg'} as unknown as MenuProduct;
 const menu=projectPublicMenu(r,t,[p,{...p,id:'p2',restaurantId:'r2'}],false);
 assert.equal(menu.products.length,1);assert.equal(menu.products[0].imageUrl,'data:image/jpeg;base64,'+jpeg);
 assert.doesNotMatch(JSON.stringify(menu),/private-original|qrThumbnailJpeg/);
 assert.equal(projectPublicMenu(r,t,[{...p,qrThumbnailJpeg:null}],false).products[0].imageUrl,'https://example.com/old.jpg');
 assert.equal(projectPublicMenu(r,t,[{...p,qrThumbnailJpeg:'<svg>',imageUrl:undefined}],false).products[0].imageUrl,undefined);
});
