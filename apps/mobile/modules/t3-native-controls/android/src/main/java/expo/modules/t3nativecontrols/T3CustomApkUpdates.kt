package expo.modules.t3nativecontrols

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal object T3CustomApkUpdates {
  private const val MAX_BYTES = 1073741824L
  private fun version(info: android.content.pm.PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun signatures(info: android.content.pm.PackageInfo): Set<String> {
    val certificates = if (Build.VERSION.SDK_INT >= 28) {
      info.signingInfo?.apkContentsSigners
    } else info.signatures
    return certificates.orEmpty().map { digest(it.toByteArray()) }.toSet()
  }

  private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256")
    .digest(bytes).joinToString("") { "%02x".format(it) }

  private fun hash(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
      val buffer = ByteArray(65536)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        digest.update(buffer, 0, count)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  @Suppress("DEPRECATION")
  private fun validate(context: Context, file: File, sha256: String, code: Long) {
    require(hash(file) == sha256) { "The APK checksum does not match the release." }
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val candidate = context.packageManager.getPackageArchiveInfo(file.path, flags)
      ?: error("The APK is not valid.")
    val installed = context.packageManager.getPackageInfo(context.packageName, flags)
    require(candidate.packageName == context.packageName) { "The APK belongs to another app." }
    require(version(candidate) == code && code > version(installed)) { "The APK version is not newer." }
    val trusted = signatures(installed)
    require(trusted.isNotEmpty() && signatures(candidate) == trusted) { "The APK signing certificate does not match this app." }
  }

  @Synchronized
  fun prepare(context: Context, url: String, sha256: String, code: Long, size: Long, onProgress: (Int) -> Unit): String {
    require(context.packageName == "com.sakari119.t3custom") { "APK updates require the production app." }
    require(Regex("[a-f0-9]{64}").matches(sha256) && code > 0 && size in 1..MAX_BYTES) { "The update metadata is not valid." }
    val parsed = URL(url)
    require(parsed.protocol == "https" && parsed.host == "github.com" &&
      parsed.path.startsWith("/sakari119/t3code/releases/download/") && parsed.path.endsWith(".apk") &&
      parsed.userInfo == null && parsed.port == -1) { "The update must come from the app release repository." }
    val directory = File(context.cacheDir, "sakari-updates").apply { mkdirs() }
    val file = File(directory, "$sha256.apk")
    if (file.isFile && file.length() == size) {
      validate(context, file, sha256, code)
      return file.path
    }
    val temporary = File(directory, "$sha256.part")
    directory.listFiles()?.filter { it != temporary && it.extension == "part" }?.forEach { it.delete() }
    if (temporary.length() > size) temporary.delete()
    var retries = 0
    while (temporary.length() != size) {
      try {
        download(parsed, temporary, size, onProgress)
      } catch (error: IOException) {
        // Keep partial bytes for the next request. Validate the entire file before installation.
        if (retries >= 2) throw error
        retries += 1
        Thread.sleep(1000L * retries)
      }
    }
    try {
      validate(context, temporary, sha256, code)
      check(temporary.renameTo(file)) { "Could not store the verified APK." }
      directory.listFiles()?.filter { it != file && it.extension == "apk" }?.forEach { it.delete() }
      return file.path
    } finally {
      temporary.delete()
    }
  }

  private fun download(parsed: URL, temporary: File, size: Long, onProgress: (Int) -> Unit) {
    val offset = temporary.length()
    val connection = parsed.openConnection() as HttpsURLConnection
    connection.connectTimeout = 30000
    connection.readTimeout = 60000
    connection.setRequestProperty("Accept-Encoding", "identity")
    if (offset > 0) connection.setRequestProperty("Range", "bytes=$offset-")
    try {
      val status = connection.responseCode
      require(connection.url.protocol == "https") { "The APK download requires HTTPS." }
      if (status == 416 && offset > 0) {
        check(temporary.delete()) { "Could not reset the partial update." }
        throw IOException("The server rejected the requested range.")
      }
      if (status in 500..599 || status == 408) throw IOException("The update server did not respond.")
      val append = status == 206
      require(status == 200 || append) { "The APK download failed." }
      if (append && connection.getHeaderField("Content-Range") != "bytes $offset-${size - 1}/$size") {
        temporary.delete()
        throw IOException("The server returned an unexpected byte range.")
      }
      connection.inputStream.buffered().use { input ->
        // A server that ignores Range sends a full response. Replace the partial file.
        FileOutputStream(temporary, append).buffered().use { output ->
          val buffer = ByteArray(65536)
          var total = if (append) offset else 0L
          var lastPercent = 0
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            require(total <= size) { "The APK exceeds the release size." }
            output.write(buffer, 0, count)
            val percent = (total * 100 / size).toInt()
            if (percent != lastPercent) {
              lastPercent = percent
              onProgress(percent)
            }
          }
          if (total != size) throw IOException("The APK download is incomplete.")
        }
      }
    } finally {
      connection.disconnect()
    }
  }

  suspend fun install(context: Context, path: String, sha256: String, code: Long): Boolean {
    val file = withContext(Dispatchers.IO) {
      val candidate = File(path).canonicalFile
      val directory = File(context.cacheDir, "sakari-updates").canonicalFile
      require(candidate.parentFile == directory && candidate.name == "$sha256.apk") { "The update file is outside the app cache." }
      validate(context, candidate, sha256, code)
      candidate
    }
    return withContext(Dispatchers.Main) {
      if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
        context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
        return@withContext false
      }
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
      context.startActivity(Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      })
      true
    }
  }
}
