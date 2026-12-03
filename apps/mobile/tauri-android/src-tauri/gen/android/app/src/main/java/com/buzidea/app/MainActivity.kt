package com.buzidea.app

import android.content.ContentUris
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup
import androidx.activity.enableEdgeToEdge
import java.io.File

/**
 * M4r7：日志规范整改版（老板要求：检查存在→无则创建→有则末尾追加）。
 *
 * 单一日志文件 boot_log.txt 的三条铁律：
 * ① 内部文件（Rust 写入）：OpenOptions create+append，天然满足；
 * ② Download/Buzidea/boot_log.txt：优先直接文件路径增量追加（自己的
 *    MediaStore 贡献文件允许直写）；失败才走 MediaStore 全量覆写（查询
 *    →无则插入→有则覆写），并清理历史 boot_log (N).txt 副本；
 * ③ 内容无变化不写盘（记录上次同步长度），杜绝每 2 秒新建文件的 bug。
 */
class MainActivity : TauriActivity() {
  private val handler = Handler(Looper.getMainLooper())
  private val internalDir = File("/data/user/0/com.buzidea.app/files")
  private val internalLog = File(internalDir, "boot_log.txt")
  private val syncedLen = HashMap<String, Int>()
  private var lastDirListing = ""

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    appLog("kotlin: activity onCreate")
    handler.postDelayed({ dumpViewTree() }, 1500)
    syncAll()
    handler.postDelayed(syncRunnable, 3000)
  }

  private val syncRunnable = object : Runnable {
    override fun run() {
      syncAll()
      handler.postDelayed(this, 3000)
    }
  }

  private fun appLog(line: String) {
    try {
      internalLog.appendText(line + "\n")
    } catch (_: Exception) {
    }
  }

  /** 视图树解剖（诊断期保留）。 */
  private fun dumpViewTree() {
    try {
      val sb = StringBuilder("kotlin: view-tree dump:\n")
      describe(window.decorView, 0, sb)
      appLog(sb.toString().trimEnd())
    } catch (e: Exception) {
      appLog("kotlin: view-tree dump failed: ${e.message}")
    }
  }

  private fun describe(v: View, depth: Int, sb: StringBuilder) {
    sb.append("  ".repeat(depth)).append(v.javaClass.name)
      .append(" [").append(v.width).append("x").append(v.height).append("]\n")
    if (v is ViewGroup) {
      for (i in 0 until v.childCount) describe(v.getChildAt(i), depth + 1, sb)
    }
  }

  private fun syncAll() {
    try {
      // 内部目录清单（诊断：确认 js_stage.txt 实际落点）
      val listing = internalDir.listFiles()
        ?.joinToString(",") { it.name + ":" + it.length() } ?: "(null)"
      if (listing != lastDirListing) {
        appLog("kotlin: internal dir = $listing")
        lastDirListing = listing
      }

      for (name in listOf("boot_log.txt", "js_stage.txt")) {
        val f = File(internalDir, name)
        if (!f.exists()) continue
        val bytes = f.readBytes()
        if (syncedLen[name] == bytes.size) continue // 无变化不写盘
        val ext = getExternalFilesDir("Buzidea")
        val extOk = try {
          ext?.mkdirs()
          val ef = ext?.resolve(name)
          // 标准“追加”语义：存在则追加增量，不存在则创建
          if (ef != null && ef.exists() && ef.length() <= bytes.size && syncedLen.containsKey(name)) {
            ef.appendText(String(bytes, syncedLen[name]!!, bytes.size - syncedLen[name]!!, Charsets.UTF_8))
          } else {
            ef?.writeBytes(bytes)
          }
          true
        } catch (_: Exception) { false }
        val dlOk = if (Build.VERSION.SDK_INT >= 29) syncToDownload(name, bytes) else false
        if (extOk || dlOk) syncedLen[name] = bytes.size
        appLog("kotlin: sync $name len=${bytes.size} ext=$extOk dl=$dlOk")
      }
    } catch (e: Exception) {
      appLog("kotlin: sync failed: ${e.message}")
    }
  }

  /** Download/Buzidea 单文件策略：直接路径优先（自有贡献文件可直写），MediaStore 兜底。 */
  private fun syncToDownload(name: String, bytes: ByteArray): Boolean {
    // 0) 清理历史重复副本 boot_log (N).txt（只删得动自己贡献的，删不动的静默跳过）
    try {
      val resolver = applicationContext.contentResolver
      val relPath = Environment.DIRECTORY_DOWNLOADS + "/Buzidea/"
      resolver.query(
        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
        arrayOf(MediaStore.MediaColumns._ID),
        MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ? AND " +
          MediaStore.MediaColumns.RELATIVE_PATH + "=?",
        arrayOf("boot_log (%).txt", relPath), null
      )?.use { c ->
        while (c.moveToNext()) {
          val dup = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0))
          try { resolver.delete(dup, null) } catch (_: Exception) { }
        }
      }
    } catch (_: Exception) { }

    // 1) 直接路径追加（Android 11+ 对自己贡献的文件允许直写；老设备常规可写）
    try {
      val dl = File(
        Environment.getExternalStorageDirectory(),
        Environment.DIRECTORY_DOWNLOADS + "/Buzidea/" + name
      )
      if (dl.exists() && dl.length() <= bytes.size && syncedLen.containsKey(name)) {
        dl.appendText(String(bytes, syncedLen[name]!!, bytes.size - syncedLen[name]!!, Charsets.UTF_8))
        return true
      }
      dl.parentFile?.mkdirs()
      dl.writeBytes(bytes)
      return true
    } catch (_: Exception) { }

    // 2) MediaStore 兜底：查询→无则插入→全量覆写（同名永远只有一个）
    return try {
      val resolver = applicationContext.contentResolver
      val relPath = Environment.DIRECTORY_DOWNLOADS + "/Buzidea/"
      var uri: Uri? = null
      resolver.query(
        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
        arrayOf(MediaStore.MediaColumns._ID),
        MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " +
          MediaStore.MediaColumns.RELATIVE_PATH + "=?",
        arrayOf(name, relPath), null
      )?.use { c ->
        if (c.moveToFirst()) {
          uri = ContentUris.withAppendedId(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0)
          )
        }
      }
      if (uri == null) {
        val values = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, name)
          put(MediaStore.MediaColumns.MIME_TYPE, "text/plain")
          put(MediaStore.MediaColumns.RELATIVE_PATH, relPath)
        }
        uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
      }
      uri?.let {
        resolver.openOutputStream(it, "wt")?.use { os -> os.write(bytes) }
      } != null
    } catch (_: Exception) {
      false
    }
  }
}
