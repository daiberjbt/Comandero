import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getAllowedTabsForRole, getDefaultTabForRole } from '../src/utils/rbac.ts';

test('Phase 6: AppShell hooks precede loading/authentication early returns', () => {
  const source = fs.readFileSync('src/App.tsx', 'utf8');
  const shell = source.slice(source.indexOf('function ComanderoAppShell()'), source.indexOf('export default function App()'));
  const loadingGuard = shell.indexOf('if (!ready || !authReady)');
  const authGuard = shell.indexOf('if (!firebaseUser || !emailVerified)');
  assert.ok(loadingGuard > 0 && authGuard > loadingGuard);
  assert.match(shell.slice(0, loadingGuard), /useEffect\s*\(/);
  assert.match(shell.slice(0, loadingGuard), /const handleTabChange = useCallback/);
  assert.doesNotMatch(shell.slice(loadingGuard), /\buse(?:State|Effect|Memo|Callback|Ref|Context|LayoutEffect|Reducer|SyncExternalStore)\s*(?:<[^>]+>)?\s*\(/);

});
test('Phase 6: default tab is authorized for every role', () => {
  for (const role of ['admin','mesero','cocina','cajero'] as const) {
    assert.ok(getAllowedTabsForRole(role).includes(getDefaultTabForRole(role)));
    assert.equal(getAllowedTabsForRole(role).includes('platform_admin'), false);
  }
});
