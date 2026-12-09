import test from 'node:test';
import assert from 'node:assert/strict';
import {HELP_TOPICS,START_CHECKLIST,filterHelpTopics} from '../src/components/settings/helpContent';
import {getAllowedTabsForRole} from '../src/utils/rbac';
test('help content has unique identifiers, valid checklist references and steps',()=>{
 const ids=new Set(HELP_TOPICS.map(t=>t.id));assert.equal(ids.size,HELP_TOPICS.length);
 assert.ok(HELP_TOPICS.length>=20);for(const t of HELP_TOPICS){assert.ok(t.steps.length>=3);if(t.target)for(const role of t.roles)assert.ok(getAllowedTabsForRole(role).includes(t.target));}
 for(const item of START_CHECKLIST)assert.ok(ids.has(item.id));
});
test('search ignores accents, supports multiple terms and categories',()=>{
 assert.ok(filterHelpTopics('invitacion qr','all','admin',false,true).some(t=>t.id==='invite'));
 assert.ok(filterHelpTopics('caja','administracion','admin',false,true).some(t=>t.id==='cash-close'));
 assert.equal(filterHelpTopics('inexistentexyz','all','admin',false,true).length,0);
});
test('role filter excludes inaccessible modules and owner-only plans',()=>{
 assert.ok(!filterHelpTopics('','all','mesero',true,false).some(t=>t.id==='checkout'));
 assert.ok(!filterHelpTopics('','all','admin',true,false).some(t=>t.id==='plans'));
 assert.ok(filterHelpTopics('','all','admin',true,true).some(t=>t.id==='plans'));
 assert.ok(filterHelpTopics('','all','cocina',true,false).some(t=>t.id==='kitchen'));
 assert.ok(filterHelpTopics('','all','cocina',false,false).some(t=>t.id==='checkout'));
});
