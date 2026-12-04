import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { getAllowedTabsForRole, getDefaultTabForRole } from '../src/utils/rbac.ts';

test('Phase 6: AppShell hooks precede loading/authentication early returns', () => {
  const source = ts.createSourceFile('App.tsx', fs.readFileSync('src/App.tsx','utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const shell = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'ComanderoAppShell');
  assert.ok(shell?.body);
  let returned = false;
  function containsReturn(node: ts.Node): boolean {
    if (ts.isReturnStatement(node)) return true;
    if (ts.isFunctionLike(node)) return false;
    return ts.forEachChild(node, containsReturn) ?? false;
  }
  function checkHooks(node: ts.Node): void {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^use[A-Z]/.test(node.expression.text)) {
      assert.equal(returned, false, 'Hook después de retorno anticipado: ' + node.expression.text);
    }
    ts.forEachChild(node, checkHooks);
  }
  for (const statement of shell.body.statements) {
    checkHooks(statement);
    if (containsReturn(statement)) returned = true;
  }
});
test('Phase 6: default tab is authorized for every role', () => {
  for (const role of ['admin','mesero','cocina','cajero'] as const) {
    assert.ok(getAllowedTabsForRole(role).includes(getDefaultTabForRole(role)));
    assert.equal(getAllowedTabsForRole(role).includes('platform_admin'), false);
  }
});
