import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { jsx, jsxs } from 'react/jsx-runtime';
import ts from 'typescript';
import { StackRouter } from 'expo-router/build/react-navigation/routers/StackRouter.js';
import { TabRouter } from 'expo-router/build/react-navigation/routers/TabRouter.js';
import { RouterActionHandling } from 'expo-router/build/react-navigation/routers/types.js';
import { resolveNavigationDestination } from 'expo-router/build/global-state/resolveNavigationDestination.js';

const { expo } = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
assert.deepEqual([...expo.platforms].sort(), ['android', 'ios']);

const courseSource = readFileSync(new URL('../app/course.tsx', import.meta.url), 'utf8');
assert.match(courseSource, /router\.dismissTo\('\/learning'\)/);
const accountSource = readFileSync(new URL('../app/accounts.tsx', import.meta.url), 'utf8');
assert.match(accountSource, /router\.dismissTo\('\/'\)/);
const stack = StackRouter({ initialRouteName: '(tabs)' });
const layout = {};
const layoutSource = ts.transpileModule(readFileSync(new URL('../app/(tabs)/_layout.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const Tabs = Object.assign(() => null, { Screen: 'Screen' });
runInNewContext(layoutSource, { exports: layout, require: name => ({
  'react/jsx-runtime': { jsx, jsxs }, 'expo-router': { Tabs },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
})[name] ?? {} });
const { backBehavior } = layout.default().props;
assert.equal(backBehavior, 'none');
const tabs = TabRouter({ initialRouteName: 'index', backBehavior });
const names = ['index', 'schedule', 'learning', 'profile'];
const tabState = {
  stale: false, type: 'tab', key: 'navigator:0', routeKeySeq: 4, index: 1, routeNames: names,
  routes: names.map((name, index) => ({ name, key: `${name}:0-${index}` })),
  history: [{ type: 'route', key: 'schedule:0-1' }],
};
const root = {
  stale: false, type: 'stack', key: 'navigator:root', routeKeySeq: 2, index: 1,
  routeNames: ['(tabs)', 'course'],
  routes: [{ name: '(tabs)', key: '(tabs):0', state: tabState }, { name: 'course', key: 'course:1' }],
};
const entry = router => ({ reduce: (state, action) => router.getStateForAction(state, action, { routeNames: state.routeNames, routeGetIdList: {} }) });
for (const index of names.keys()) {
  const state = { ...tabState, index, history: [{ type: 'route', key: tabState.routes[index].key }] };
  assert.equal(entry(tabs).reduce(state, { type: 'GO_BACK' }), RouterActionHandling.Unhandled, names[index]);
  const rootOnly = { ...root, index: 0, routes: [{ ...root.routes[0], state }] };
  assert.equal(entry(stack).reduce(rootOnly, { type: 'GO_BACK' }), RouterActionHandling.Unhandled, names[index]);
}
const registry = new Map([[root.key, entry(stack)], [tabState.key, entry(tabs)]]);
const routeNode = { children: [{ route: '(tabs)', children: names.map(route => ({ route, children: [] })) }, { route: 'course', children: [] }] };

for (const name of ['index', 'learning', 'profile']) {
  const action = resolveNavigationDestination({
    targetState: { routes: [{ name: '(tabs)', state: { routes: [{ name }] } }] },
    navigationState: root, routeNode, registry, action: { type: 'POP_TO', payload: {} },
  });
  const result = registry.get(root.key).reduce(root, action).state;
  assert.deepEqual(result.routes.map(route => route.key), ['(tabs):0']);
  assert.equal(result.index, 0);
  const selectedTabs = result.routes[0].state;
  assert.equal(selectedTabs.routes[selectedTabs.index].name, name);
}

for (const name of ['index', 'learning']) {
  const source = { ...tabState, index: names.indexOf(name) };
  const todoRoot = { ...root, index: 1, routeNames: ['(tabs)', 'todo'], routes: [
    { name: '(tabs)', key: '(tabs):0', state: source },
    { name: 'todo', key: 'todo:1', params: { id: 'homework:3:7', accountId: '42' } },
  ] };
  const result = entry(stack).reduce(todoRoot, { type: 'GO_BACK' }).state;
  assert.deepEqual(result.routes.map(route => route.key), ['(tabs):0']);
  assert.equal(result.routes[0].state.routes[result.routes[0].state.index].name, name);
}

console.log('Navigation self-check passed');
