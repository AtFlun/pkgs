# 更新日志

## [1.1.1] - 2026-12-01 22:12
### 修复
- `install` 补装声明版本已是最新但本地未安装或实装不一致的依赖;安装前移除该包目录,规避 npm 依 lockfile 判定 up to date 不重装;装后回读校验,不符计入 failed;
### 文档
- README 特性补充 `install` 补装行为;

## [1.1.0] - 2026-11-28 21:09
### 新增
- `check` 支持 overrides 字段(含嵌套),可升项单独返回并可按需并入 upgrades;
- 可升级项补充 `sameNewer`、`oppNewer`、`alt` 字段,供交互与附注直接读取,避免各处重复比较版本;
- 命令行交互按升级方向分派:同类与异类都有更高版本时二选一,只有同类更高时直接升级,只有异类更高时二选一;
- 命令行管道模式可逐行消费交互输入,非 TTY 时补回显;
### 修复
- `install` 对 overrides 项不再执行 npm install,只写回 package.json,避免 EOVERRIDE;
- `decideNext` 对 `latest` 为 null 的项先判空再比较,修复显式指定稳定版时的崩溃;
- 显式 `-p` 时,无更高预发布的包回落更高稳定版,不再被误判为保持;
- 交互提示措辞三处统一,消除"或任意键"与"保持当前"混用;

## [1.0.1] - 2026-11-25 16:39
### 首发
- 首次发布 @flun/pkgs;提供依赖升级检查、版本更新与安装三大能力;
- `check()` 查询根目录 package.json 中可升级依赖,返回可升级项、跳过项与联网状态;
- `update()` 将可升级版本写回根目录 package.json;
- `install()` 写回后执行 npm install 安装最新依赖;
- 命令行新增 `--choose`/`-c` 显式指定预发布/稳定版,与函数 `choose` 取值同形;
- 新增短别名 `-s`/`--stable`(稳定版)、`-p`/`--prerelease`(预发布),对称等价 `--choose`;
### 文档
- README 目录树补 `render.js`,统一函数顺序为 check、install、update;
- 命令行示例归位到命令行章节;`choose` 段补全写 `prerelease`/`stable`;