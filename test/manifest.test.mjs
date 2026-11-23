// 1.1 验收：manifest 必须字段齐全，cordis.patch.yml 存在且指向这个包。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from './helpers.mjs';

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('dsh 段：plugin / bundle.patch / client.platform', () => {
  assert.equal(manifest.dsh?.plugin, true);
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(manifest.dsh?.client?.platform, 'web');
  assert.equal(manifest.type, 'module');
  assert.ok(manifest.engines?.node);
});

test('cordis.patch.yml 存在，插的是这个包', () => {
  const patchPath = path.join(ROOT, 'cordis.patch.yml');
  assert.ok(fs.existsSync(patchPath), 'cordis.patch.yml 不存在');
  const patch = fs.readFileSync(patchPath, 'utf8');
  assert.match(patch, /insert:/);
  assert.match(patch, /name:\s*dsh-round-loop/);
  assert.match(patch, /id:\s*round-loop/);
});

test('exports 与 files：运行时要用的东西都声明了', () => {
  assert.equal(manifest.main, 'lib/index.js');
  assert.equal(manifest.exports?.['.'], './lib/index.js');
  assert.equal(manifest.exports?.['./client'], './lib/client.js');
  assert.equal(manifest.exports?.['./locale/*.json'], './locale/*.json');
  assert.equal(manifest.exports?.['./icon'], './icon.svg');
  for (const entry of ['bin', 'lib', 'locale', 'cordis.patch.yml', 'icon.svg']) {
    assert.ok(manifest.files.includes(entry), `files 缺 ${entry}`);
  }
  assert.equal(manifest.bin?.['round-loop'], './bin/round-loop.mjs');
});

test('locale：中英文都有标题与说明', () => {
  for (const name of ['zh.json', 'en.json']) {
    const file = path.join(ROOT, 'locale', name);
    assert.ok(fs.existsSync(file), `${name} 不存在`);
    const locale = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(locale.meta?.title?.length > 0, `${name} 缺 meta.title`);
    assert.ok(locale.meta?.description?.length > 20, `${name} 缺 meta.description`);
  }
});

test('icon.svg：是 SVG、体积在 256 KiB 以内', () => {
  const file = path.join(ROOT, 'icon.svg');
  assert.ok(fs.existsSync(file));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text.trimStart().slice(0, 5), /<svg/);
  assert.match(text, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(fs.statSync(file).size < 256 * 1024);
});

test('入口文件真的存在', () => {
  for (const file of ['lib/index.js', 'lib/client.js', 'bin/round-loop.mjs']) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} 不存在`);
  }
});
