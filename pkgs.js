import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { compareVer, resolveLatest, resolvePrerelease } from './net.js';
import { printCheck, printFlowStart, printInstall, printReconcile, printUpdate } from './render.js';

const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'],
  SEMVER = /^(?<prefix>\^|~|>=|<=|>|<|=)?(?<version>\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/,
  // 目标版本已由 check 定好:回调优先;choose 为 s/stable 时切稳定版(不降级);否则跟随 check 结论
  decideNext = async (item, choose, ctx) => {
    if (typeof choose === 'function') {
      const picked = await choose(item, ctx);
      if (picked) return { picked, next: item.prefix + picked };
    }
    if (choose === 's' || choose === 'stable') {
      if (item.latest && compareVer(item.latest, item.current) > 0)
        return { picked: item.latest, next: item.prefix + item.latest };
      if (item.prerelease && compareVer(item.prerelease, item.current) > 0)
        return { held: true, picked: item.current, next: item.range, reason: '显式指定稳定版,仅预发布更高' };
    }
    if (choose === 'p' || choose === 'prerelease') {
      if (item.prerelease && compareVer(item.prerelease, item.current) > 0)
        return { picked: item.prerelease, next: item.prefix + item.prerelease };
      if (item.latest && compareVer(item.latest, item.current) > 0)
        return { picked: item.latest, next: item.prefix + item.latest };
    }
    return { picked: item.target, next: item.next };
  },
  findRoot = start => {
    let dir = path.resolve(start || process.cwd());
    while (true) {
      if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  },
  parseRange = raw => {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return { skip: '版本范围为空' };
    if (/^(?:workspace|file|link|portal|patch):/i.test(text)) return { skip: '本地或工作区引用' };
    if (/^(?:git|git\+|ssh|https?):/i.test(text) || /^[\w.-]+\/[\w.-]+(?:#|$)/.test(text)) return { skip: '非 npm 来源' };
    if (/^npm:/i.test(text)) return { skip: '包别名引用' };
    if (text === '*') return { skip: '星号通配,保留原值' };
    if (text === 'latest' || text === 'next') return { skip: '标签名,需手动升级' };
    if (text.includes('||') || /\s/.test(text)) return { skip: '复合范围' };
    const matched = SEMVER.exec(text);
    if (!matched) return { skip: /[xX*]/.test(text) ? '通配范围' : '无法识别的范围' };
    return { prefix: matched.groups.prefix || '', version: matched.groups.version };
  },
  readInstalled = (root, name) => {
    const file = path.join(root, 'node_modules', name, 'package.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).version || null; }
    catch { return null; }
  },
  readManifest = root => {
    const file = path.join(root, 'package.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { throw new Error(`读取 ${file} 失败:${err.message}`); }
  },
  // 声明已是最新但本地实装不一致的依赖:先说明并列表,再逐个安装;重复执行幂等
  reconcileInstalled = async (root, options, out) => {
    const manifest = readManifest(root), installed = [], failed = [], todo = [];
    for (const field of FIELDS) {
      const block = manifest[field];
      if (!block || typeof block !== 'object') continue;
      for (const [name, range] of Object.entries(block)) {
        const parsed = parseRange(range);
        if (parsed.skip) continue;
        const actual = readInstalled(root, name);
        if (actual === parsed.version) continue;
        todo.push({
          name, field, range, actual, current: actual || '未安装', target: parsed.version,
          picked: parsed.version, next: range
        });
      }
    }
    if (!todo.length) return { installed, failed };
    const rows = todo,
      hasItems = Boolean(out.upgrades.length || out.choices.length || (out.overrides || []).length);
    if (options.print !== false) printReconcile(rows, hasItems);
    for (const item of todo) {
      try {
        // npm 以 lockfile 判 up to date,实装目录被改脏时不会重装;先移除该包目录,强制重新落盘
        fs.rmSync(path.join(root, 'node_modules', item.name), { recursive: true, force: true });
        runNpmInstall(root, `${item.name}@${item.target}`, options.stdio);
        const after = readInstalled(root, item.name);
        if (after !== item.target)
          failed.push({ ...item, actual: after, reason: `安装后实装 ${after || '未安装'},与目标 ${item.target} 不符` });
        else installed.push({ ...item, actual: after });
      }
      catch (err) { failed.push({ ...item, reason: err.message || String(err) }); }
    }
    return { installed, failed };
  },
  resolveRoot = start => {
    const root = findRoot(start);
    if (!root) throw new Error('未找到 package.json,请在项目内运行或通过 root 指定目录');
    return root;
  },
  // overrides 递归收集:只取字符串叶子,记录 path;foo$bar 引用选择器首版跳过;复用 parseRange 跳过规则
  // 复用 node 自带的 npm-cli.js,避免 Windows 下 shell 解析 npm.cmd 的差异
  npmCliPath = () => {
    const guess = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) ? process.env.npm_execpath
      : (fs.existsSync(guess) ? guess : null);
  },
  npmCmd = () => (process.platform === 'win32' ? 'npm.cmd' : 'npm'),
  runNpm = (args, { cwd, stdio } = {}) => {
    const npmCli = npmCliPath();
    if (npmCli) return execFileSync(process.execPath, [npmCli, ...args],
      { cwd, encoding: 'utf8', stdio: stdio || 'pipe', shell: false });
    return execFileSync(npmCmd(), args, { cwd, encoding: 'utf8', stdio: stdio || 'pipe', shell: true });
  },
  runNpmInstall = (root, spec, stdio) => { runNpm(['install', spec], { cwd: root, stdio }); },
  // 全局模式:各包独立安装在 npm root -g 下,没有聚合 package.json
  globalRoot = () => {
    const text = String(runNpm(['root', '-g']) || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
    if (!text || !fs.existsSync(text)) throw new Error(`无法定位全局包目录:${text || '空'}`);
    return text;
  },
  readGlobalPkg = dir => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      return pkg.name && pkg.version ? { name: pkg.name, version: pkg.version } : null;
    } catch { return null; }
  },
  scanGlobal = root => {
    const out = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '.bin') continue;
      const dirs = entry.name.startsWith('@')
        ? fs.readdirSync(path.join(root, entry.name), { withFileTypes: true })
          .filter(sub => sub.isDirectory()).map(sub => path.join(root, entry.name, sub.name))
        : [path.join(root, entry.name)];
      for (const dir of dirs) {
        const pkg = readGlobalPkg(dir);
        if (pkg) out.push(pkg);
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  collectOverrides = manifest => {
    const out = [], skipped = [], walk = (node, pth) => {
      if (!node || typeof node !== 'object') return;
      for (const [key, val] of Object.entries(node)) {
        const base = { name: key, field: 'overrides', path: [...pth, key], range: val };
        if (val && typeof val === 'object') walk(val, base.path);
        else if (key.includes('$')) skipped.push({ ...base, reason: '引用选择器,需手动升级' });
        else {
          const parsed = parseRange(val);
          if (parsed.skip) skipped.push({ ...base, reason: parsed.skip });
          else out.push({ ...base, prefix: parsed.prefix, current: parsed.version, pre: parsed.version.includes('-') });
        }
      }
    };
    walk(manifest.overrides, []);
    return { out, skipped };
  },
  // overrides 按 path 下钻到叶子赋值,保留嵌套结构与 $ 键
  setOverride = (manifest, pth, next) => {
    let node = manifest.overrides;
    if (!node || typeof node !== 'object') return;
    for (const seg of pth.slice(0, -1)) {
      if (!node[seg] || typeof node[seg] !== 'object') return;
      node = node[seg];
    }
    const leaf = pth[pth.length - 1];
    if (node[leaf] !== undefined) node[leaf] = next;
  },
  applyUpgrade = (ctx, { recordInstall = false, skipMissing = false } = {}) => {
    const { item, picked, next, manifest, updated, installed } = ctx;
    if (item.field === 'overrides') setOverride(manifest, item.path, next);
    else {
      const block = manifest[item.field];
      if (!block || !(item.name in block)) { if (skipMissing) return; }
      else if (block[item.name] !== next) block[item.name] = next;
    }
    if (recordInstall) installed.push({ ...item, picked, next });
    updated.push({ ...item, picked, next });
  },
  writeManifest = (root, manifest) => {
    const file = path.join(root, 'package.json'), raw = fs.readFileSync(file, 'utf8'),
      sample = /\n([ \t]+)\S/.exec(raw), indent = sample ? sample[1] : '  ',
      eol = raw.includes('\r\n') ? '\r\n' : '\n',
      text = JSON.stringify(manifest, null, indent).replace(/\n/g, eol);
    fs.writeFileSync(file, text);
  },
  // 共用版本比较:本地项与 registry 最新/预发布对比,缺版本的计入 skipped
  classify = (items, latest, pre, online, skipped) => {
    const upgrades = [], choices = [];
    for (const item of items) {
      const stable = latest[item.name];
      if (!stable) {
        skipped.push({ ...item, reason: online ? 'registry 无此包' : '离线,未取到版本' });
        continue;
      }
      const preTarget = pre[item.name] || null, stableNewer = compareVer(stable, item.current) > 0,
        preNewer = Boolean(preTarget) && compareVer(preTarget, item.current) > 0;
      if (item.pre) {
        if (preNewer) {
          const altStable = stableNewer && compareVer(stable, preTarget) > 0 ? stable : null;
          upgrades.push({
            ...item, latest: stableNewer ? stable : null, prerelease: preTarget, target: preTarget,
            mode: 'pre', next: item.prefix + preTarget, sameNewer: true, oppNewer: stableNewer,
            alt: altStable ? { label: '最新稳定版', version: altStable, pre: false } : null
          });
        }
        else if (stableNewer) choices.push({
          ...item, latest: stable, prerelease: preTarget, target: item.current, mode: 'choose',
          next: item.prefix + item.current, sameNewer: false, oppNewer: true, alt: null
        });
      }
      else if (stableNewer) {
        const oppPre = preTarget && compareVer(preTarget, stable) > 0 ? preTarget : null;
        upgrades.push({
          ...item, latest: stable, prerelease: oppPre, target: stable, mode: 'stable',
          next: item.prefix + stable, sameNewer: true, oppNewer: Boolean(oppPre),
          alt: oppPre ? { label: '最新预发布', version: oppPre, pre: true } : null
        });
      }
      else if (preNewer) choices.push({
        ...item, latest: stable, prerelease: preTarget, target: item.current, mode: 'choose',
        next: item.prefix + item.current, sameNewer: false, oppNewer: true, alt: null
      });
    }
    return { upgrades, choices };
  };

/**
 * 查询根目录 package.json 中可升级的依赖,默认打印结果
 * >查看定义:@see {@link check}
 * @param {{root?: string, refresh?: boolean, overrides?: boolean, print?: boolean}} [options] root 指定项目根目录;
 *   refresh 忽略缓存;overrides 是否连同 overrides 可升项一起处理;print 传 false 时不打印,便于调用方自行输出
 * @returns {Promise<object>} root、upgrades、choices、skipped、online、warnings、overrides
 */
const check = async (options = {}) => {
  const root = resolveRoot(options.root), manifest = readManifest(root), skipped = [],
    items = [], overridesUpgrades = [], ovItems = [], names = new Set(), warnings = [];

  for (const field of FIELDS) {
    const block = manifest[field];
    if (!block || typeof block !== 'object') continue;
    for (const [name, range] of Object.entries(block)) {
      const parsed = parseRange(range);
      if (parsed.skip) { skipped.push({ name, field, range, reason: parsed.skip }); continue; }
      names.add(name), items.push({
        name, field, range, prefix: parsed.prefix, current: parsed.version, pre: parsed.version.includes('-')
      });
    }
  }
  if (manifest.resolutions) warnings.push('根目录 resolutions 未自动处理,请手动核对');
  const { out: ovOut, skipped: ovSkipped } = manifest.overrides ? collectOverrides(manifest) : { out: [], skipped: [] };
  skipped.push(...ovSkipped);
  for (const item of ovOut) names.add(item.name), ovItems.push(item);

  const { data: latest, online } = await resolveLatest([...names], Boolean(options.refresh)),
    { data: pre } = await resolvePrerelease(items.filter(i => latest[i.name]).map(i => i.name));
  const { upgrades, choices } = classify(items, latest, pre, online, skipped);
  for (const item of ovItems) {
    const stable = latest[item.name];
    if (!stable) skipped.push({ ...item, reason: online ? 'registry 无此包' : '离线,未取到版本' });
    else if (compareVer(stable, item.current) > 0) overridesUpgrades.push({
      ...item, latest: stable, prerelease: null, target: stable, mode: 'stable',
      next: item.prefix + stable, sameNewer: true, oppNewer: false
    });
  }
  if (options.overrides) upgrades.push(...overridesUpgrades);
  const result = { root, upgrades, choices, skipped, online, warnings, overrides: overridesUpgrades };
  if (options.print !== false) printCheck(result);
  return result;
},
  // 抽出 update/install 共用骨架,差异由 handleItem 承担;依赖 check 与 writeManifest 故排其后
  withUpgrades = async (options, handleItem, preResult) => {
    const result = preResult || await check({ ...options, print: false }), manifest = readManifest(result.root),
      updated = [], installed = [], failed = [], pending = [],
      list = [...result.upgrades, ...result.choices].concat(options.overrides ? (result.overrides || []) : []),
      maxNameW = Math.max(0, ...list.map(i => String(i.name).length));
    for (const item of list) {
      const decided = await decideNext(item, options.choose, { maxNameW });
      if (decided.held) { pending.push({ ...item, ...decided, explicit: true }); continue; }
      const { picked, next } = decided;
      if (next === item.range) {
        if (item.mode === 'choose') pending.push({ ...item, picked, next, explicit: typeof options.choose === 'string' });
        continue;
      }
      await handleItem({ item, picked, next, manifest, result, updated, installed, failed });
    }
    if (updated.length || installed.length) writeManifest(result.root, manifest);
    return { result, updated, installed, failed, pending };
  },
  // 抽出 install/update 共用骨架:查询-询问-处理-写入-打印;差异由 handleItem/makeOut/printer 承担
  runFlow = async (verb, options, handleItem, makeOut, printer) => {
    let overrides = options.overrides;
    const probe = await check({ ...options, overrides: false, print: false });
    if (options.print !== false) overrides = await printFlowStart(verb, probe, options.askOverrides, overrides);
    const flow = await withUpgrades({ ...options, overrides, print: false }, handleItem, probe),
      out = { ...makeOut(flow, options), interactive: options.interactive === true };
    if (options.print !== false) printer(out, overrides ? [] : (out.overrides || []), true);
    return out;
  };
/**
 * 查询全局已安装包中可升级的项,默认打印结果
 * >查看定义:@see {@link checkGlobal}
 * @param {{refresh?: boolean, print?: boolean}} [options] refresh 忽略缓存;print 传 false 时不打印
 * @returns {Promise<object>} root、upgrades、choices、skipped、online、warnings、overrides
 */
const checkGlobal = async (options = {}) => {
  const root = globalRoot(), skipped = [], warnings = [],
    items = scanGlobal(root).map(pkg => ({
      name: pkg.name, field: 'global', range: pkg.version, prefix: '', current: pkg.version,
      pre: pkg.version.includes('-')
    }));
  const { data: latest, online } = await resolveLatest(items.map(i => i.name), Boolean(options.refresh)),
    { data: pre } = await resolvePrerelease(items.filter(i => latest[i.name]).map(i => i.name));
  const { upgrades, choices } = classify(items, latest, pre, online, skipped),
    result = { root, upgrades, choices, skipped, online, warnings, overrides: [] };
  if (options.print !== false) printCheck(result);
  return result;
};
/**
* 逐包升级并安装依赖,默认打印结果;每个包单独执行 npm install <name>@<picked>,
* 成功写入 package.json 并计入 installed,失败计入 failed 且不中断继续下一个
* >查看定义:@see {@link install}
* @param {{root?: string, refresh?: boolean, stdio?: string, choose?: 'p'|'s'|Function, print?: boolean}} [options]
* 同 check; stdio 传给 npm;choose 同 update('p'/'s' 或回调);print 传 false 时不打印
* @returns {Promise<object>} check 结果加 installed 成功项、failed 失败项、command(npm 命令名)
*/
const install = async (options = {}) => {
  let printArgs = {};
  const out = await runFlow('安装', options,
      async ({ item, picked, next, manifest, result, updated, installed, failed }) => {
        if (item.field === 'overrides') {
          applyUpgrade({ item, picked, next, manifest, updated, installed }, { recordInstall: true });
          return;
        }
        try {
          runNpmInstall(result.root, `${item.name}@${picked}`, options.stdio);
          applyUpgrade({ item, picked, next, manifest, updated, installed }, { recordInstall: true });
        }
        catch (err) { failed.push({ ...item, reason: err.message || String(err) }); }
      },
      flow => ({
        ...flow.result, updated: flow.updated, installed: flow.installed, failed: flow.failed, pending: flow.pending,
        command: npmCmd()
      }), (flow, ignored, previewed) => { printArgs = { ignored, previewed }; }),
    done = await reconcileInstalled(out.root, options, out),
    final = { ...out, installed: [...out.installed, ...done.installed], failed: [...out.failed, ...done.failed] };
  if (options.print !== false) printInstall(final, printArgs.ignored, printArgs.previewed);
  return final;
};

/**
 * 逐包升级并安装全局包,默认打印结果;全局无根 package.json,行为与 updateGlobal 一致
 * >查看定义:@see {@link installGlobal}
 * @param {object} [options] refresh 忽略缓存;stdio 传给 npm;choose 同 update;print 传 false 时不打印
 * @returns {Promise<object>} checkGlobal 结果加 installed 成功项、failed 失败项、pending、updated、command
 */
const installGlobal = async (options = {}) => {
  const probe = await checkGlobal({ ...options, print: false });
  if (options.print !== false) await printFlowStart('安装', probe, options.askOverrides, undefined);
  const list = [...probe.upgrades, ...probe.choices], installed = [], failed = [], pending = [],
    maxNameW = Math.max(0, ...list.map(i => String(i.name).length));
  for (const item of list) {
    const decided = await decideNext(item, options.choose, { maxNameW });
    if (decided.held) { pending.push({ ...item, ...decided, explicit: true }); continue; }
    const { picked, next } = decided;
    if (next === item.range) {
      if (item.mode === 'choose') pending.push({ ...item, picked, next, explicit: typeof options.choose === 'string' });
      continue;
    }
    try {
      runNpm(['install', '-g', `${item.name}@${picked}`], { stdio: options.stdio });
      installed.push({ ...item, picked, next });
    } catch (err) { failed.push({ ...item, reason: err.message || String(err) }); }
  }
  const final = { ...probe, updated: installed, installed, failed, pending, command: npmCmd(),
    interactive: options.interactive === true };
  if (options.print !== false) printInstall(final, [], true);
  return final;
};
/**
 * 更新根目录 package.json 中可升级的依赖(不执行 npm install),默认打印结果
 * >查看定义:@see {@link update}
 * @param {{root?: string, refresh?: boolean, choose?: 'p'|'s'|Function, print?: boolean}} [options] 同 check;
 *   choose 预发布选择:'p'/'prerelease' 取预发布(缺省),'s'/'stable' 取稳定版,也可传回调 (item)=>version;
 *   print 传 false 时不打印
 * @returns {Promise<object>} check 结果加 updated 已写入项
 */
const update = async (options = {}) => runFlow('更新', options,
  ({ item, picked, next, manifest, updated }) =>
    applyUpgrade({ item, picked, next, manifest, updated }, { skipMissing: true }),
  flow => ({ ...flow.result, updated: flow.updated, pending: flow.pending }), printUpdate);

/**
 * 更新全局已安装包,默认打印结果;全局无根 package.json,行为与 installGlobal 一致
 * >查看定义:@see {@link updateGlobal}
 * @param {object} [options] 同 checkGlobal、installGlobal
 * @returns {Promise<object>} 同 installGlobal
 */
const updateGlobal = async (options = {}) => installGlobal(options);
export { check, checkGlobal, install, installGlobal, update, updateGlobal };