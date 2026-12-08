import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeNavigation,navigationPath,sameNavigation} from '../src/utils/navigationHistory';
const uid='alice';
test('navigation entries preserve the sequence and selected settings section',()=>{
 const make=(tab:string,section='all')=>normalizeNavigation({comandero:true,uid,tab,section},uid,'admin',false);
 const stack=[make('tables'),make('cash'),make('reports'),make('settings'),make('settings','sincronizacion')];
 assert.deepEqual(stack.reverse().map(x=>[x.tab,x.section]),[['settings','sincronizacion'],['settings','all'],['reports','all'],['cash','all'],['tables','all']]);
 assert.equal(sameNavigation(make('cash'),make('cash')),true);
 assert.equal(sameNavigation(make('settings'),make('settings','ayuda')),false);
});
test('history never restores another account or unauthorized view',()=>{
 assert.equal(normalizeNavigation({comandero:true,uid:'bob',tab:'cash'},uid,'mesero',false).tab,'tables');
 assert.equal(normalizeNavigation({comandero:true,uid,tab:'cash'},uid,'mesero',false).tab,'tables');
 assert.equal(normalizeNavigation({comandero:true,uid,tab:'settings',section:'plan_publicidad'},uid,'mesero',false).section,'all');
 assert.equal(normalizeNavigation(null,uid,'cocina',false,'platform_admin').tab,'kitchen');
 assert.equal(navigationPath(normalizeNavigation(null,uid,'admin',true,'platform_admin')),'/platform-admin');
});
