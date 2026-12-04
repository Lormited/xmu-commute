import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const feedback = [];
const platform = { OS: 'android' };
const haptics = {
  AndroidHaptics: { Virtual_Key: 'virtual-key' },
  ImpactFeedbackStyle: { Light: 'light' },
  performAndroidHapticsAsync: async type => { feedback.push(type); },
  impactAsync: async style => { feedback.push(style); },
};
function load(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
  const exports = {};
  const require = name => {
    assert.ok(name in dependencies, `unexpected dependency ${name}`);
    return dependencies[name];
  };
  new Function('require', 'exports', outputText)(require, exports);
  return exports;
}

const { lightFeedback, withLightFeedback } = load('../src/haptics.ts', { 'expo-haptics': haptics, 'react-native': { Platform: platform } });
const actions = [];
const toggle = withLightFeedback(value => actions.push(value));
assert.equal(toggle(true), 1);
assert.equal(toggle(false), 2);
assert.deepEqual(actions, [true, false]);
assert.deepEqual(feedback, ['virtual-key', 'virtual-key'], 'one system virtual-key pulse per Android switch callback');
platform.OS = 'ios';
lightFeedback();
assert.deepEqual(feedback, ['virtual-key', 'virtual-key', 'light'], 'one light impact on iOS');
platform.OS = 'android';

const { usePressGuard } = load('../src/press-guard.ts', {
  react: { useRef: current => ({ current }) },
  './demo-data': await import('../src/demo-data.ts'),
  './haptics': { lightFeedback },
});
let presses = 0;
const pointer = (pageX, pageY) => ({ nativeEvent: { pageX, pageY } });
const navigation = usePressGuard(() => presses++, true);
navigation.onTouchStart(pointer(100, 100));
navigation.onTouchMove(pointer(120, 100));
navigation.onPress(pointer(120, 100));
assert.equal(presses, 0);
assert.equal(feedback.length, 3, 'card swipe must not vibrate');
navigation.onTouchStart(pointer(100, 100));
navigation.onPress(pointer(100, 100));
assert.equal(presses, 1);
assert.deepEqual(feedback, ['virtual-key', 'virtual-key', 'light', 'virtual-key'], 'activated navigation produces one system pulse');
const ordinary = usePressGuard(() => presses++);
ordinary.onPress();
assert.equal(presses, 2);
assert.equal(feedback.length, 4, 'ordinary taps keep their original feedback');

console.log('haptics selfcheck passed');
