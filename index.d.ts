import { check, checkGlobal, install, installGlobal, update, updateGlobal } from './pkgs.js';

// =================================== pkgs.js ===================================
/**
 * ```js
 * // 文件导出内容
 * check();        // 查询根目录 package.json 中可升级的依赖
 * checkGlobal();  // 查询全局已安装包中可升级的项
 * install();      // 逐包升级并安装依赖
 * installGlobal();// 逐包升级并安装全局包
 * update();       // 更新根目录 package.json 中可升级的依赖(不执行 npm install)
 * updateGlobal(); // 同 installGlobal,全局无根 package.json
 * ```
 * >查看定义:@see {@link check}、{@link checkGlobal}、{@link install}、{@link installGlobal}、
 *   {@link update}、{@link updateGlobal}
 */
declare module './pkgs.js' {
  export * from './pkgs.js';
}


// ================================ 导出入口 ================================
/**
 * @flun/pkgs - 依赖包升级检查、版本更新、安装最新依赖模块 主要功能:
 * ```js
 * check();        // 查询根目录 package.json 中可升级的依赖
 * checkGlobal();  // 查询全局已安装包中可升级的项
 * install();      // 逐包升级并安装依赖
 * installGlobal();// 逐包升级并安装全局包
 * update();       // 更新根目录 package.json 中可升级的依赖(不执行 npm install)
 * updateGlobal(); // 同 installGlobal,全局无根 package.json
 * ```
 * ---
 * >
 * ```js
 *  // 默认使用示例
 *  import { check, checkGlobal, install, installGlobal, update, updateGlobal } from '@flun/pkgs';
 *
 *  await check();
 *  await checkGlobal();
 *  await install();
 *  await installGlobal();
 *  await update();
 *  await updateGlobal();
 * ```
 * ---
 * >查看定义:@see {@link check}、{@link checkGlobal}、{@link install}、{@link installGlobal}、
 *   {@link update}、{@link updateGlobal}
 */
declare module './index.js' {
  export * from './pkgs.js';
}