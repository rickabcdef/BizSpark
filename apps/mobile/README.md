# Buzidea Mobile — Android 手机版（PM 专属模块，2026-12-02 立项）

老板已拍板：**Tauri 2 Android 壳 + 100% 复用 Vue3 前端 + Python 引擎移植为 TypeScript 跑进前端 WebView**。
无引擎进程、无 Python、无 Node —— 只剩一个 WebView，轻量优先（澎湃OS 手机，重=死机）。

## 目录结构

```
apps/mobile/
├─ README.md            ← 本文件（模块地图 + 工序）
├─ tauri-android/       ← 二期：Tauri 2 Android 壳（APK 打包工程）
└─ engine-ts/           ← 一期：Python 引擎 → TypeScript 移植（4370 行，逐模块对拍）
    ├─ src/engine/      ← 诊断/详情/评分/问答（对应 apps/core/engine/）
    ├─ src/library/     ← 库加载/schema/校验/delta
    ├─ src/render/      ← PDF(jsPDF)/CSV 导出
    ├─ src/state/       ← 本地状态/设置/存档/合并
    ├─ snapshot/        ← 金标准抓取（capture.py：跑桌面 Python 引擎 → golden/）
    ├─ golden/          ← 金标准快照（JSONL + 导出文件），对拍基准，禁止手改
    └─ tests/           ← 对拍 runner（TS 输出 vs 金标准，逐字节语义比对）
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

- M1 引擎 TS 移植全绿（对拍 100%） ← 当前
- M2 Tauri 2 Android 壳出第一个 APK
- M3 真机验收：安装包 ≤10MB、冷启动 ≤1.5s、全流程跑通、导出可打开、三轮操作无崩溃
