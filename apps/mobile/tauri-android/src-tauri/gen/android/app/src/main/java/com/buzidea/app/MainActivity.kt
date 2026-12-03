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
 * M4r5 诊断构建：白屏根因定位。
 * ① Activity 生命周期 + 视图树解剖（WebView 是否真的被创建进界面）
 * ② 每 2s 同步内部日志（boot_log.txt / js_stage.txt）到：
 *    a) Download/Buzidea/（MediaStore，Android 10+ 免权限）
 *    b) Android/data/com.buzidea.app/files/Buzidea/
 * ③ 每次同步结果写回日志（成功/失败可见）
 */
class MainActivity : TauriActivity() {
  private val handler = Handler(Looper.getMainLooper())
  private val internalLog = File("/data/user/0/com.buzidea.app/files/boot_log.txt")

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    appLog("kotlin: activity onCreate")
    handler.postDelayed({ dumpViewTree() }, 1500)
    syncAll()
    handler.postDelayed(syncRunnable, 2000)
  }

  private val syncRunnable = object : Runnable {
    override fun run() {
      syncAll()
      handler.postDelayed(this, 2000)
    }
  }

  private fun appLog(line: String) {
    try {
      internalLog.appendText(line + "\n")
    } catch (_: Exception) {
    }
  }

  /** 解剖视图树：WebView 到底在不在界面里、树的完整结构。 */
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
      val internal = File("/data/user/0/com.buzidea.app/files")
      val names = listOf("boot_log.txt", "js_stage.txt")
      val results = StringBuilder("kotlin: sync:")
      for (name in names) {
        val f = File(internal, name)
        if (!f.exists()) { results.append(" $name=missing"); continue }
        val bytes = try { f.readBytes() } catch (_: Exception) { results.append(" $name=read-fail"); continue }
        val ext = getExternalFilesDir("Buzidea")
        val extOk = try { ext?.mkdirs(); ext?.resolve(name)?.writeBytes(bytes); true } catch (_: Exception) { false }
        val dlOk = if (Build.VERSION.SDK_INT >= 29) syncToDownload(name, bytes) else false
        results.append(" $name(ext=").append(extOk).append(",dl=").append(dlOk).append(")")
      }
      appLog(results.toString())
    } catch (e: Exception) {
      appLog("kotlin: sync failed: ${e.message}")
    }
  }

  private fun syncToDownload(name: String, bytes: ByteArray): Boolean {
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
