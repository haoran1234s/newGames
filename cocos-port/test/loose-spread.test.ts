// 微信构建用 Babel loose 模式，[...x] 会编译成 [].concat(x)。x 不是数组（Set、Map 迭代器、字符串等）时
// 不会展开，而 Node 直接跑源码发现不了。这里用类型检查把这种写法拦下来，改用 Array.from(x)。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const creator = process.env.COCOS_CREATOR_DIR ?? 'D:/Cocos/Creator/3.8.8';

function loadTypeScript(): any {
  for (const id of ['typescript', `${creator}/resources/app.asar.unpacked/node_modules/typescript`]) {
    try { return require(id); } catch { /* 试下一个位置 */ }
  }
  return null;
}

const ts = loadTypeScript();
const root = fileURLToPath(new URL('../assets/scripts', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

test('游戏脚本只对数组使用 ... 展开', { skip: ts ? false : '找不到 TypeScript' }, () => {
  const files = sources(root);
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    allowImportingTsExtensions: true,
    noEmit: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  });
  const checker = program.getTypeChecker();
  const isArray = (t: any): boolean => t.isUnion()
    ? t.types.every(isArray)
    : checker.isArrayType(t) || checker.isTupleType(t) || !!(t.flags & ts.TypeFlags.Any);
  const bad: string[] = [];
  for (const file of files) {
    const source = program.getSourceFile(file.replace(/\\/g, '/'));
    assert.ok(source, `未能读取 ${file}`);
    const visit = (node: any): void => {
      if (ts.isSpreadElement(node) && !isArray(checker.getTypeAtLocation(node.expression))) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        bad.push(`${relative(resolve(root), file)}:${line + 1} ${node.getText()}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.deepEqual(bad, []);
});
