# @flun/pkgs

## 简介

Flun 依赖升级工具:查询项目中可升级的依赖,把新版本写回根目录 package.json,逐包安装最新依赖;

提供 `check`、`update`、`install` 三个函数,以及 `pkgs` 命令行;库入口只导出这三个函数,
联网查询、版本对比、本地缓存与终端渲染均在内部完成;

---

## 特性

- `check` 查询根目录 package.json 中可升级的依赖,返回可升级项、可选保持项、跳过项与联网状态;
- `update` 把可升级版本写回根目录 package.json,不执行 npm install;
- `install` 逐包执行 npm install,成功计入 installed、失败计入 failed 且不中断继续下一个;
  - overrides 项只写回 package.json,不执行 npm install;
- 声明版本已是最新但本地未安装或实装不一致时,按声明版本补装;安装前移除该包目录,装后回读校验;
- 支持 dependencies、devDependencies、optionalDependencies、peerDependencies 四个字段;
- 支持 overrides 字段(含嵌套),可升项与主依赖一并处理;
- 可升级项同时给出稳定版最新值与最高预发布值;交互时二选一,单一升级方向不询问;
- 版本对比忽略 build 元数据,预发布版低于对应正式版;
- npm 版本查询缓存 1 小时,-r 或 --refresh 可重新查询;
- 联网失败或超时时降级处理并标注离线状态,不中断使用;
- 工作区与本地引用、git/ssh/http 来源、npm: 别名、通配与复合范围等非常规范围自动跳过并给出原因;
- 全局模式 `pkgs g c/u/i` 与 `checkGlobal`/`installGlobal`/`updateGlobal` 操作全局已安装包,语义与项目模式对应命令一致;

---
## 包目录结构

随包发布的文件:

```text
@flun/pkgs/
├── bin/
│   └── cli.js       命令行入口(bin: pkgs)
├── CHANGELOG.md     更新日志
├── README.md        本文件
├── index.d.ts       类型声明
├── index.js         库入口,转发 pkgs.js 的导出
├── net.js           联网查询最新版本、预发布版本与本地缓存
├── pkgs.js          check / update / install 三个函数与共用流程骨架
├── render.js        终端输出渲染与格式化
├── LICENSE          许可
└── package.json     包配置
```

---

## 安装

```sh
npm i -D @flun/pkgs  # 本地安装
npm i -g @flun/pkgs  # 全局安装(推荐)
```

---

## 命令行

### 子命令

| 参数           | 作用                                          |
| -------------- | --------------------------------------------- |
| `c`, `check`   | 查询项目中可升级的依赖                        |
| `u`, `update`  | 更新 package.json 中的依赖版本,不执行安装     |
| `i`, `install` | 逐包升级并安装依赖,失败不中断继续下一个       |
| `g <命令>`     | 全局模式:对全局已安装包执行 c/u/i,如 pkgs g c |
| `help`         | 输出帮助                                      |

### 选项

| 参数                 | 作用                                                   |
| -------------------- | ------------------------------------------------------ |
| `-r`, `--refresh`    | 重新查询 registry,忽略 1 小时缓存                      |
| `--choose`, `-c`     | 预发布或稳定版:`p` 预发布,`s` 稳定版;仅 update/install |
| `-s`, `--stable`     | 等价 `--choose s`                                      |
| `-p`, `--prerelease` | 等价 `--choose p`                                      |
| `--overrides`        | 连同 overrides 可升项一起处理;不传时交互询问           |

### 交互规则

不传 `--choose`/`-s`/`-p` 时逐项询问:

- 同类与异类都有更高版本:输入 `2` 选相反类型,输入任意键或 `1` 或确认键选当前类型;
- 只有同类更高版本:不询问,直接升级;
- 只有异类更高版本:输入 `2` 升级到该版本,输入任意键或 `1` 或确认键保持当前(不升级);

存在 overrides 可升项时,先询问是否连同处理,回答 `y` 才一并更新或安装;

### 全局模式

子命令首参为 `g` 或 `global` 时操作全局已安装包,全局没有聚合 package.json:

- `pkgs g c`: 扫描 `npm root -g` 下各包,查询最新与预发布版本并输出可升级项;
- `pkgs g u`、`pkgs g i`: 逐包执行 `npm install -g <name>@<版本>`,失败不中断继续下一个;
  - 全局无版本号可写回,`u` 与 `i` 行为一致,均直接安装;
  - `--overrides` 与补装校验不适用,忽略;
- `-r`、`--choose`/`-s`/`-p` 与交互规则同项目模式;

---
## 函数方式

```js
import { check, checkGlobal, install, installGlobal, update, updateGlobal } from '@flun/pkgs';

await check();        // 查询根目录 package.json 中可升级的依赖
await install();      // 逐包升级并安装依赖
await update();       // 更新根目录 package.json 中可升级的依赖(不执行 npm install)

await checkGlobal();   // 查询全局已安装包中可升级的项
await installGlobal(); // 逐包升级并安装全局包
await updateGlobal();  // 同 installGlobal,全局无根 package.json
```

上述函数均返回结果对象,默认打印终端表格;传 `print: false` 时不打印,便于调用方自行输出;

- `check` 返回 root、upgrades、choices、skipped、online、warnings、overrides;
  - overrides 字段始终列出全部可升 overrides 项;传 overrides: true 时同时并入 upgrades;
- `update` 返回 check 结果加 updated、pending;
- `install` 返回 check 结果加 updated、installed、failed、pending、command;
- `checkGlobal` 返回 root(全局 node_modules)、upgrades、choices、skipped、online、warnings、overrides(空数组);
- `installGlobal`、`updateGlobal` 返回 checkGlobal 结果加 updated、installed、failed、pending、command;

每个可升级项包含 name、field、range、prefix、current、pre、latest、prerelease、
target、mode、next、sameNewer、oppNewer、alt;

函数方式不进入交互;未显式指定 `choose` 或 `overrides` 时,相关项按默认规则处理并计入 pending,结果中打印未显式指定的提示;

---

## 参考配置

以下为函数接受的选项,使用前无需通读;`root`、`overrides` 仅项目模式函数有效;

| 参数        | 作用                                                                  |
| ----------- | --------------------------------------------------------------------- |
| `root`      | 指定项目根目录;默认从当前工作目录向上查找 package.json                |
| `refresh`   | 忽略 1 小时缓存,强制查询 registry                                     |
| `choose`    | 预发布选择,见下节;仅 update/install 有效                              |
| `overrides` | 是否处理 overrides 可升项;不传不处理,true 处理;仅 update/install 有效 |
| `stdio`     | 透传给 npm install 的标准 IO 方式;仅 install 有效                     |
| `print`     | 传 false 时不打印;三者均可用                                          |

### 预发布选择(choose)

| 值                 | 行为                                                                 |
| ------------------ | -------------------------------------------------------------------- |
| 不传               | 跟随查询结论:当前是稳定版升稳定版,当前是预发布升预发布               |
| `p` / `prerelease` | 预发布优先:有更高预发布升预发布,否则有更高稳定版升稳定版             |
| `s` / `stable`     | 稳定版优先:有更高稳定版升稳定版;无更高稳定版但有更高预发布时保持当前 |
| 回调               | 按项自定义,入参为升级项,返回值决定安装版本;返回 falsy 时回落默认行为 |

---

## 常见问题

**问:为什么某些依赖被跳过?**

答:版本范围为空、本地或工作区引用、非 npm 来源、npm 包别名、星号、标签名、复合范围、
通配范围、无法识别的范围,均跳过并给出原因;

**问:函数方式不传 choose 为什么有忽略行?**

答:函数方式不进入交互;当前是稳定版、只有预发布更高时,按默认规则保持当前并计入 pending,
结果打印未显式指定 choose 参数;传 `choose: 'p'` 则升预发布;

**问:函数方式不传 overrides 为什么不处理?**

答:为避免未显式授权就修改 overrides,不传时不处理,可升项计入 pending 并打印提示;传 `overrides: true` 则一并处理;

---

## 许可证

ISC

---

## 贡献

- 主页:[npm 包页面](https://www.npmjs.com/package/@flun/pkgs#readme)
- 源码:[GitHub](https://github.com/AtFlun/pkgs)
- 中国镜像:[gitee](https://gitee.com/AtFlun/pkgs)
- 问题反馈:[Issues](https://github.com/AtFlun/pkgs/issues)