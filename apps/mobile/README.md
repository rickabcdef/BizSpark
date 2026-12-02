# Buzidea Mobile — Android 手机版（PM 专属模块，2026-12-02 立项）

老板已拍板：**Tauri 2 Android 壳 + 100% 复用 Vue3 前端 + Python 引擎移植为 TypeScript 跑进前端 WebView**。
无引擎进程、无 Python、无 Node —— 只剩一个 WebView，轻量优先（澎湃OS 手机，重=死机）。

## 目录结构

```
apps/mobile/
├─ README.md            ← 本文件（模块地图 + 工序）
├─ tauri-android/       ← 二期：Tauri 2 Android 壳（APK 打包工程）
│   ├─ src/             ← 前端：复用 web 视图/组件（删 Activate）
│   │   ├─ bridge/env.ts     ← 虚拟 FS：state/库预读内存 + 防抖落盘（引擎同步接口零改动）
│   │   ├─ bridge/cmd.ts     ← §2.4 冻结命令表同名同形；引擎 TS 直调（无 sidecar）
│   │   └─ mobile-data/      ← 打包基线：baseline_v1.json + fallback_ideas.json（en-US）
│   ├─ src-tauri/       ← Rust 壳：shell_paths/读写盘/导出落盘（原子写）
│   │   └─ gen/android/      ← tauri android init 生成（Gradle 工程）
│   └─ dist/            ← vite 产物（构建生成）
└─ engine-ts/           ← 一期：Python 引擎 → TypeScript 移植（逐模块对拍）
    ├─ src/engine/      ← 诊断/详情/评分/问答（对应 apps/core/engine/）
    ├─ src/render/      ← PDF(jsPDF)/CSV 导出 + jspdf_writer.ts
    ├─ src/state/       ← 本地状态/设置/存档/合并
    ├─ snapshot/        ← 金标准抓取（capture.py：跑桌面 Python 引擎 → golden/）
    ├─ golden/          ← 金标准快照（JSONL + 导出文件），对拍基准，禁止手改
    └─ tests/           ← 对拍 runner（npm run parity 四套全绿）
```

## 铁律（500 强工序）

1. **移植一个模块，对拍一个模块**：TS 输出与金标准不一致就不得进下一个模块；
2. **对拍口径分三类**：
   - 数据命令（diagnose/get_idea/state/settings…）：JSON 语义级一致（剔除路径/版本/时间戳后逐字段比）；
   - CSV 导出：文本逐行一致；
   - PDF 导出：jsPDF 与 reportlab 字节必不同 → 只对拍响应元数据 + 文件名格式 + 关键文案抽查；
3. **授权模块不上手机**（老板已定：无需注册/授权码/账户，Store 渠道即授权）；
4. **手机端五个钉死的坑**（详见需求讨论记录）：返回键逐页处理、导出走 MediaStore 到 Download/Buzidea、
   升级不清用户数据、后台被杀可恢复续做、文案 en-US。

## 命令面（移植范围）

ping / diagnose / get_idea / export_plan / export_csv / get_state / save_answers / save_idea /
list_saved / clear_saved / compare_ideas / get_settings / set_settings / log_crash /
check_library / apply_delta（license 三条不上手机）

## 里程碑

- M1 引擎 TS 移植全绿（对拍 100%，2026-12-02 完成）
- M2 Tauri 2 Android 壳出第一个 APK ← 当前（环境：JDK17 + SDK35 + NDK27.2；tauri android init 已生成）
- M3 真机验收：安装包 ≤10MB、冷启动 ≤1.5s、全流程跑通、导出可打开、三轮操作无崩溃；
  Download 公共目录落点（MediaStore）在此阶段升级

## M2 关键决策（防止后面踩坑）

1. **引擎同步接口冻结不动**：手机壳用"内存虚拟 FS"桥接（启动预读 state/库，写操作防抖落盘）；
2. **§2.4 命令表同名同形**：视图层零改动，cmd.ts 从 IPC+sidecar 换成引擎直调；
3. **副作用镜像桌面 main.py**：diagnose→saveLastResult（F-02）、export_plan→rememberExportDir（F-10）；
4. **导出落盘**：引擎写内存缓冲 → bridge 统一 invoke 落盘（M2 先应用专属目录，M3 升级 MediaStore→Download）；
5. **裁剪面**：license 三命令/check_library/apply_delta/log_crash 恒空；zhpack 恒 en-US；
6. **本地环境**：JAVA_HOME=C:\Program Files\Microsoft\jdk-17.0.21.103-hotspot；
   ANDROID_HOME=D:\Android\Sdk；NDK_HOME=D:\Android\Sdk\ndk\27.2.12479018。
