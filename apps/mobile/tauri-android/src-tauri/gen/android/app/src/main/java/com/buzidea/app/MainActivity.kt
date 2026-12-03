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
import androidx.activity.enableEdgeToEdge
import java.io.File

/**
 * M4r4 诊断构建：白屏定位用。
 * Rust 层把关键事件追加写入内部 boot_log.txt；本类：
 * ① 补充 Activity 生命周期标记；
 * ② 每 2 秒把内部日志同步两份出去——
 *    a) 应用外部专属目录 Android/data/com.buzidea.app/files/Buzidea/
 *    b) 公共下载目录 Download/Buzidea/（MediaStore，Android 10+ 免权限）
 * 用户从文件管理器 → 下载 → Buzidea 即可取 boot_log.txt。
 */
class MainActivity : TauriActivity() {
  private val handler = Handler(Looper.getMainLooper())
  private val internalLog = File("/data/user/0/com.buzidea.app/files/boot_log.txt")

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    appLog("kotlin: activity onCreate")
    syncLogs()
    handler.postDelayed(syncRunnable, 2000)
  }

  private val syncRunnable = object : Runnable {
    override fun run() {
      syncLogs()
      handler.postDelayed(this, 2000)
    }
  }

  private fun appLog(line: String) {
    try {
      internalLog.appendText(line + "\n")
    } catch (_: Exception) {
    }
  }

  private fun syncLogs() {
    try {
      if (!internalLog.exists()) return
      val bytes = internalLog.readBytes()
      // ① 应用外部专属目录（免权限，文件管理器可达）
      try {
        val dir = getExternalFilesDir("Buzidea")
        dir?.mkdirs()
        dir?.resolve("boot_log.txt")?.writeBytes(bytes)
      } catch (_: Exception) {
      }
      // ② 公共下载目录 Download/Buzidea（Android 10+ MediaStore 免权限）
      if (Build.VERSION.SDK_INT >= 29) syncToDownload(bytes)
    } catch (_: Exception) {
    }
  }

  private fun syncToDownload(bytes: ByteArray) {
    try {
      val resolver = applicationContext.contentResolver
      val relPath = Environment.DIRECTORY_DOWNLOADS + "/Buzidea/"
      var uri: Uri? = null
      resolver.query(
        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
        arrayOf(MediaStore.MediaColumns._ID),
        MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " +
          MediaStore.MediaColumns.RELATIVE_PATH + "=?",
        arrayOf("boot_log.txt", relPath), null
      )?.use { c ->
        if (c.moveToFirst()) {
          uri = ContentUris.withAppendedId(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0)
          )
        }
      }
      if (uri == null) {
        val values = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, "boot_log.txt")
          put(MediaStore.MediaColumns.MIME_TYPE, "text/plain")
          put(MediaStore.MediaColumns.RELATIVE_PATH, relPath)
        }
        uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
      }
      uri?.let {
        resolver.openOutputStream(it, "wt")?.use { os -> os.write(bytes) }
      }
    } catch (_: Exception) {
    }
  }
}
